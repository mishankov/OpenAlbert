package integrations

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"openalbert/apps/backend/internal/domain"
	"openalbert/apps/backend/internal/telemetry"
)

func TestHTTPClientUsesClonedHardenedHTTP2Transport(t *testing.T) {
	defaultTransport := http.DefaultTransport.(*http.Transport)
	defaultHTTP2Before := defaultTransport.HTTP2

	c1 := httpClient(nil, 10*time.Second)
	c2 := httpClient(&http.Client{Timeout: 5 * time.Second}, 10*time.Second)

	for i, c := range []*http.Client{c1, c2} {
		tr, ok := c.Transport.(*http.Transport)
		if !ok || tr == nil {
			t.Fatalf("client %d: expected cloned *http.Transport, got %T", i, c.Transport)
		}
		if tr == defaultTransport {
			t.Fatalf("client %d: reused http.DefaultTransport directly", i)
		}
		if tr.HTTP2 == nil {
			t.Fatalf("client %d: missing HTTP2 config", i)
		}
		if tr.HTTP2.SendPingTimeout != 15*time.Second || tr.HTTP2.PingTimeout != 10*time.Second || tr.HTTP2.WriteByteTimeout != 10*time.Second {
			t.Fatalf("client %d: unexpected HTTP2 config: %+v", i, tr.HTTP2)
		}
	}
	if c1.Transport == c2.Transport {
		t.Fatal("expected distinct cloned transports per client")
	}
	if defaultTransport.HTTP2 != defaultHTTP2Before {
		t.Fatal("http.DefaultTransport.HTTP2 was mutated")
	}

	custom := transportFunc(func(r *http.Request) (*http.Response, error) { return nil, errors.New("unused") })
	cCustom := httpClient(&http.Client{Transport: custom}, 10*time.Second)
	if cCustom.Transport == nil {
		t.Fatal("custom transport lost")
	}
	if _, isDefault := cCustom.Transport.(*http.Transport); isDefault {
		t.Fatal("custom transport was overwritten")
	}

	tg, err := NewTelegram(TelegramConfig{Token: "secret", AllowedUserIDs: []int64{7}})
	if err != nil {
		t.Fatal(err)
	}
	if tg.client.Transport == tg.pollClient.Transport {
		t.Fatal("Telegram polling and outbound clients must not share a transport")
	}

	injected := hardenedTransport()
	tgInjected, err := NewTelegram(TelegramConfig{
		Token:          "secret",
		AllowedUserIDs: []int64{7},
		HTTPClient:     &http.Client{Transport: injected},
	})
	if err != nil {
		t.Fatal(err)
	}
	if tgInjected.client.Transport != injected {
		t.Fatal("outbound client did not keep injected *http.Transport")
	}
	if tgInjected.pollClient.Transport == tgInjected.client.Transport {
		t.Fatal("Telegram polling client must clone an injected *http.Transport for pool isolation")
	}
}

type blackholeWriteConn struct {
	net.Conn
	stalled *atomic.Bool
}

func (c *blackholeWriteConn) Write(p []byte) (int, error) {
	if c.stalled.Load() {
		// Simulate packets accepted into a stalled TCP Send-Q that never reach the peer.
		return len(p), nil
	}
	return c.Conn.Write(p)
}

func newHTTP2TelegramTestServer(t *testing.T, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	server := httptest.NewUnstartedServer(handler)
	server.EnableHTTP2 = true
	server.StartTLS()
	t.Cleanup(server.Close)
	return server
}

func TestTelegramPollRecoversFromStalledHTTP2ConnectionViaPingTimeout(t *testing.T) {
	var requests atomic.Int32
	server := newHTTP2TelegramTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor != 2 {
			t.Errorf("expected HTTP/2 request, got %s", r.Proto)
		}
		requests.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
	})

	var dials atomic.Int32
	var stallFirst atomic.Bool
	baseTransport := server.Client().Transport.(*http.Transport).Clone()
	baseTransport.ForceAttemptHTTP2 = true
	baseTransport.HTTP2 = &http.HTTP2Config{
		SendPingTimeout:  80 * time.Millisecond,
		PingTimeout:      80 * time.Millisecond,
		WriteByteTimeout: 80 * time.Millisecond,
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	baseTransport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := dialer.DialContext(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		if dials.Add(1) == 1 {
			return &blackholeWriteConn{Conn: conn, stalled: &stallFirst}, nil
		}
		return conn, nil
	}

	tg, err := NewTelegram(TelegramConfig{
		Token:          "secret-token-ping",
		BaseURL:        server.URL,
		AllowedUserIDs: []int64{7},
		HTTPClient:     &http.Client{Transport: baseTransport, Timeout: 5 * time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Establish a healthy pooled HTTP/2 connection.
	if _, err := tg.Poll(context.Background(), 0); err != nil {
		t.Fatalf("initial poll failed: %v", err)
	}
	if dials.Load() != 1 {
		t.Fatalf("expected 1 dial after initial poll, got %d", dials.Load())
	}

	// Blackhole the first connection; HTTP/2 ping health check should abort well before the 5s client timeout.
	stallFirst.Store(true)
	started := time.Now()
	_, err = tg.Poll(context.Background(), 0)
	elapsed := time.Since(started)
	if err == nil {
		t.Fatal("expected stalled poll to fail")
	}
	if elapsed >= 2*time.Second {
		t.Fatalf("stalled HTTP/2 connection took too long to fail (%v); expected ping timeout", elapsed)
	}
	var transportErr *TelegramTransportError
	if !errors.As(err, &transportErr) || transportErr.Category != "connection" {
		t.Fatalf("expected connection transport error, got %T (%v)", err, err)
	}
	if strings.Contains(err.Error(), "secret-token-ping") || strings.Contains(err.Error(), server.URL) {
		t.Fatalf("error leaked secret or URL: %v", err)
	}

	// Subsequent poll must recover automatically on a brand-new TCP connection.
	if _, err := tg.Poll(context.Background(), 0); err != nil {
		t.Fatalf("recovery poll failed: %v", err)
	}
	if dials.Load() != 2 {
		t.Fatalf("expected fresh TCP dial on recovery, got %d dials", dials.Load())
	}
	if requests.Load() != 2 {
		t.Fatalf("expected 2 server requests, got %d", requests.Load())
	}
}

func TestTelegramPollClosesIdleHTTP2ConnectionOnClientTimeout(t *testing.T) {
	var requests atomic.Int32
	server := newHTTP2TelegramTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor != 2 {
			t.Errorf("expected HTTP/2 request, got %s", r.Proto)
		}
		requests.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
	})

	var dials atomic.Int32
	var stallFirst atomic.Bool
	baseTransport := server.Client().Transport.(*http.Transport).Clone()
	baseTransport.ForceAttemptHTTP2 = true
	baseTransport.HTTP2 = &http.HTTP2Config{
		SendPingTimeout:  15 * time.Second,
		PingTimeout:      10 * time.Second,
		WriteByteTimeout: 10 * time.Second,
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	baseTransport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := dialer.DialContext(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		if dials.Add(1) == 1 {
			return &blackholeWriteConn{Conn: conn, stalled: &stallFirst}, nil
		}
		return conn, nil
	}

	tg, err := NewTelegram(TelegramConfig{
		Token:          "secret-token-timeout",
		BaseURL:        server.URL,
		AllowedUserIDs: []int64{7},
		HTTPClient:     &http.Client{Transport: baseTransport, Timeout: 120 * time.Millisecond},
	})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := tg.Poll(context.Background(), 0); err != nil {
		t.Fatalf("initial poll failed: %v", err)
	}
	if dials.Load() != 1 {
		t.Fatalf("expected 1 dial after initial poll, got %d", dials.Load())
	}

	// Blackhole the first connection; client timeout fires before HTTP/2 ping timeout.
	stallFirst.Store(true)
	_, err = tg.Poll(context.Background(), 0)
	if err == nil {
		t.Fatal("expected stalled poll to time out")
	}
	var transportErr *TelegramTransportError
	if !errors.As(err, &transportErr) || transportErr.Category != "timeout" {
		t.Fatalf("expected timeout transport error, got %T (%v)", err, err)
	}

	// CloseIdleConnections on transport error must evict the stalled HTTP/2 socket so the next poll dials fresh.
	if _, err := tg.Poll(context.Background(), 0); err != nil {
		t.Fatalf("recovery poll after timeout failed: %v", err)
	}
	if dials.Load() != 2 {
		t.Fatalf("expected 2 dials after CloseIdleConnections recovery, got %d", dials.Load())
	}
	if requests.Load() != 2 {
		t.Fatalf("expected 2 server requests, got %d", requests.Load())
	}
}

func TestTelegramTransportErrorClassificationAndRedaction(t *testing.T) {
	const secretToken = "999999:SUPER_SECRET_BOT_TOKEN_XYZ"
	secretURL := "https://api.telegram.org/bot" + secretToken + "/getUpdates"

	cases := []struct {
		name         string
		rawErr       error
		wantCategory string
		wantCode     string
	}{
		{
			name:         "timeout",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: context.DeadlineExceeded},
			wantCategory: "timeout",
			wantCode:     "timeout",
		},
		{
			name:         "dns",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: &net.OpError{Op: "dial", Err: &net.DNSError{Err: "no such host " + secretToken, Name: "api.telegram.org"}}},
			wantCategory: "dns",
			wantCode:     "dns_failed",
		},
		{
			name:         "eof",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: io.ErrUnexpectedEOF},
			wantCategory: "eof",
			wantCode:     "connection_eof",
		},
		{
			name:         "reset",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: &net.OpError{Op: "read", Err: syscall.ECONNRESET}},
			wantCategory: "reset",
			wantCode:     "connection_reset",
		},
		{
			name:         "tls",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: tls.AlertError(40)},
			wantCategory: "tls",
			wantCode:     "tls_failed",
		},
		{
			name:         "http2 connection lost",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: errors.New("http2: client connection lost")},
			wantCategory: "connection",
			wantCode:     "connection_failed",
		},
		{
			name:         "unknown error",
			rawErr:       &url.Error{Op: "Post", URL: secretURL, Err: errors.New("opaque failure " + secretToken)},
			wantCategory: "unknown",
			wantCode:     "telegram_request_failed",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
				return nil, tc.rawErr
			})}
			tg, err := NewTelegram(TelegramConfig{
				Token:          secretToken,
				BaseURL:        "https://api.telegram.org",
				AllowedUserIDs: []int64{7},
				HTTPClient:     client,
			})
			if err != nil {
				t.Fatal(err)
			}
			_, err = tg.Poll(context.Background(), 0)
			if err == nil {
				t.Fatal("expected poll error")
			}
			var transportErr *TelegramTransportError
			if !errors.As(err, &transportErr) {
				t.Fatalf("expected *TelegramTransportError, got %T (%v)", err, err)
			}
			if transportErr.Category != tc.wantCategory {
				t.Fatalf("category = %q, want %q", transportErr.Category, tc.wantCategory)
			}
			diag := telemetry.Classify(err)
			if diag.Code != tc.wantCode || !diag.Retryable {
				t.Fatalf("telemetry.Classify = %+v, want code=%q retryable=true", diag, tc.wantCode)
			}
			for _, text := range []string{err.Error(), fmt.Sprintf("%+v", err), diag.Code, diag.Reason} {
				if strings.Contains(text, secretToken) || strings.Contains(text, "api.telegram.org") {
					t.Fatalf("redaction failed in %q", text)
				}
			}
		})
	}
}

type failingReadCloser struct {
	err error
}

func (f failingReadCloser) Read([]byte) (int, error) { return 0, f.err }
func (f failingReadCloser) Close() error             { return nil }

func TestTelegramPollClassifiesMidBodyReadFailureWithoutLeakingSecrets(t *testing.T) {
	const secretToken = "777777:MID_BODY_SECRET_TOKEN"
	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       failingReadCloser{err: fmt.Errorf("read failed for %s: %w", r.URL.String(), io.ErrUnexpectedEOF)},
			Request:    r,
		}, nil
	})}
	tg, err := NewTelegram(TelegramConfig{
		Token:          secretToken,
		BaseURL:        "https://api.telegram.org",
		AllowedUserIDs: []int64{7},
		HTTPClient:     client,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = tg.Poll(context.Background(), 0)
	if err == nil {
		t.Fatal("expected mid-body read error")
	}
	var transportErr *TelegramTransportError
	if !errors.As(err, &transportErr) || transportErr.Category != "eof" {
		t.Fatalf("expected eof transport error, got %T (%v)", err, err)
	}
	diag := telemetry.Classify(err)
	if diag.Code != "connection_eof" || !diag.Retryable {
		t.Fatalf("telemetry.Classify = %+v, want connection_eof retryable", diag)
	}
	if strings.Contains(err.Error(), secretToken) || strings.Contains(err.Error(), "api.telegram.org") {
		t.Fatalf("mid-body error leaked token or URL: %v", err)
	}
}

func TestTelegramOutboundMidBodyDeadlineRemainsDeliveryUnknown(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Millisecond)
	defer cancel()

	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		// Wait for the caller deadline to expire after Telegram accepted the send and returned headers.
		<-r.Context().Done()
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       failingReadCloser{err: r.Context().Err()},
			Request:    r,
		}, nil
	})}
	tg, err := NewTelegram(TelegramConfig{
		Token:          "secret",
		BaseURL:        "https://api.telegram.org",
		AllowedUserIDs: []int64{7},
		HTTPClient:     client,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = tg.Send(ctx, domain.Conversation{OwnerID: 7, ChatID: 7, Private: true}, "hello")
	var unknown *TelegramDeliveryError
	if !errors.As(err, &unknown) || !unknown.Unknown {
		t.Fatalf("expected unknown delivery error, got %T (%v)", err, err)
	}
	diag := telemetry.Classify(err)
	if diag.Code != "delivery_unknown" || diag.Retryable {
		t.Fatalf("telemetry.Classify = %+v, want code=delivery_unknown retryable=false", diag)
	}
}
