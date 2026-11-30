package integrations

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log/slog"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"openalbert/apps/backend/internal/domain"
	"openalbert/apps/backend/internal/messagefmt"
)

type TelegramConfig struct {
	Widgets          string // auto (default), on (always probe), off (text only).
	Logger           *slog.Logger
	Token            string
	BaseURL          string // Optional Bot API server root; default https://api.telegram.org.
	OwnerUserID      int64  // Optional; defaults to AllowedUserIDs[0] when unset.
	AllowedUserIDs   []int64
	AllowedGroupIDs  []int64 // Groups disabled by default; participants inside these groups are accepted.
	WorkspaceGroupID int64   // Optional negative supergroup ID restricted to OwnerUserID.
	AllowBotMessages bool    // Accept bot participants in allowed groups; private-chat bot messages remain ignored.
	HTTPClient       *http.Client
	PollTimeout      time.Duration
	MaxFileBytes     int64
}
type Telegram struct {
	widgetMu               sync.Mutex
	widgetUnavailableUntil time.Time
	widgetUnavailable      *WidgetFallbackError
	ChatGPT                *ChatGPTControls
	config                 TelegramConfig
	client                 *http.Client
	pollMu                 sync.Mutex
	pollClient             *http.Client
	ownerID                int64
	workspaceGroupID       int64
	users                  map[int64]bool
	groups                 map[int64]bool
	username               string // Set by ConfigureCommands before polling starts.
}
type Update struct {
	Offset        int64
	Incoming      *domain.Incoming
	WidgetQuery   *domain.WidgetQuery
	CallbackQuery *domain.CallbackQuery
}
type TelegramError struct {
	Status         int
	Description    string // Bounded API diagnostic; Error() deliberately stays generic.
	Rejected       bool   // Telegram explicitly returned ok:false; an HTTP error alone is ambiguous.
	Code           int
	RetryAfter     time.Duration
	NotModified    bool
	MessageMissing bool
	ThreadMissing  bool
}

func (e *TelegramError) HTTPStatus() int        { return e.Code }
func (e *TelegramError) IsMessageMissing() bool { return e.MessageMissing }
func (e *TelegramError) IsThreadMissing() bool  { return e.ThreadMissing }

// TelegramDeliveryError means the send may have reached Telegram, but an acknowledgement
// was not safely received. Do not automatically retry it: that could duplicate a message.
type TelegramDeliveryError struct {
	Cause   error
	Unknown bool
}

func (e *TelegramDeliveryError) Error() string         { return "Telegram delivery outcome is unknown" }
func (e *TelegramDeliveryError) Unwrap() error         { return e.Cause }
func (e *TelegramDeliveryError) DeliveryUnknown() bool { return e.Unknown }
func deliveryError(err error) error {
	if err == nil {
		return nil
	}
	var rejected *TelegramError
	if errors.As(err, &rejected) && rejected.Rejected && rejected.Status < 500 && rejected.Code < 500 {
		return err
	}
	return &TelegramDeliveryError{Cause: err, Unknown: true}
}

// TelegramTransportError records a safe, redacted transport failure category
// without retaining request URLs, bot tokens, or raw network error strings.
type TelegramTransportError struct {
	Category string
}

func (e *TelegramTransportError) Error() string {
	if e.Category == "" || e.Category == "unknown" {
		return "Telegram request failed"
	}
	return "Telegram request failed (" + e.Category + ")"
}

func (e *TelegramTransportError) DiagnosticCode() string {
	switch e.Category {
	case "timeout":
		return "timeout"
	case "dns":
		return "dns_failed"
	case "eof":
		return "connection_eof"
	case "reset":
		return "connection_reset"
	case "tls":
		return "tls_failed"
	case "connection":
		return "connection_failed"
	default:
		return "telegram_request_failed"
	}
}

func classifyTelegramTransportError(err error) *TelegramTransportError {
	if err == nil {
		return &TelegramTransportError{Category: "unknown"}
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) {
		return &TelegramTransportError{Category: "timeout"}
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return &TelegramTransportError{Category: "timeout"}
	}
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) {
		return &TelegramTransportError{Category: "dns"}
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return &TelegramTransportError{Category: "eof"}
	}
	if errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.EPIPE) || errors.Is(err, syscall.ECONNABORTED) {
		return &TelegramTransportError{Category: "reset"}
	}
	var tlsAlert tls.AlertError
	var tlsRecord tls.RecordHeaderError
	var x509Unknown x509.UnknownAuthorityError
	var x509Invalid x509.CertificateInvalidError
	var x509Host x509.HostnameError
	if errors.As(err, &tlsAlert) || errors.As(err, &tlsRecord) || errors.As(err, &x509Unknown) || errors.As(err, &x509Invalid) || errors.As(err, &x509Host) {
		return &TelegramTransportError{Category: "tls"}
	}
	var opErr *net.OpError
	if errors.As(err, &opErr) || errors.Is(err, net.ErrClosed) {
		return &TelegramTransportError{Category: "connection"}
	}
	inner := err
	for {
		var urlErr *url.Error
		if !errors.As(inner, &urlErr) || urlErr.Err == nil {
			break
		}
		inner = urlErr.Err
	}
	if msg := inner.Error(); strings.HasPrefix(msg, "http2:") || strings.HasPrefix(msg, "stream error:") {
		return &TelegramTransportError{Category: "connection"}
	}
	return &TelegramTransportError{Category: "unknown"}
}

func (e *TelegramError) Error() string { return fmt.Sprintf("Telegram API error %d", e.Code) }
func NewTelegram(c TelegramConfig) (*Telegram, error) {
	if c.Widgets == "" {
		c.Widgets = "auto"
	}
	if c.Widgets != "auto" && c.Widgets != "on" && c.Widgets != "off" {
		return nil, errors.New("TELEGRAM_WIDGETS must be auto, on or off")
	}
	if c.Token == "" || strings.ContainsAny(c.Token, "/?#\r\n") {
		return nil, errors.New("Telegram bot token is required and must not contain URL separators")
	}
	if len(c.AllowedUserIDs) == 0 {
		return nil, errors.New("at least one Telegram allowed user ID is required")
	}
	if c.BaseURL == "" {
		c.BaseURL = "https://api.telegram.org"
	}
	base, err := providerURL(c.BaseURL)
	if err != nil {
		return nil, err
	}
	c.BaseURL = base
	if c.PollTimeout <= 0 {
		c.PollTimeout = 25 * time.Second
	}
	if c.PollTimeout > 50*time.Second {
		c.PollTimeout = 50 * time.Second
	}
	if c.MaxFileBytes <= 0 {
		c.MaxFileBytes = 20 << 20
	}
	requestTimeout := c.PollTimeout + 15*time.Second
	pollClient := httpClient(c.HTTPClient, requestTimeout)
	if c.HTTPClient != nil && c.HTTPClient.Transport != nil {
		if tr, ok := pollClient.Transport.(*http.Transport); ok && tr != nil {
			pollClient.Transport = tr.Clone()
		}
	}
	t := &Telegram{
		config:     c,
		client:     httpClient(c.HTTPClient, requestTimeout),
		pollClient: pollClient,
		users:      map[int64]bool{},
		groups:     map[int64]bool{},
	}
	for _, id := range c.AllowedUserIDs {
		if id <= 0 {
			return nil, errors.New("Telegram user IDs must be positive")
		}
		t.users[id] = true
	}
	for _, id := range c.AllowedGroupIDs {
		if id >= 0 {
			return nil, errors.New("Telegram group IDs must be negative")
		}
		t.groups[id] = true
	}
	if c.WorkspaceGroupID > 0 {
		return nil, errors.New("Telegram workspace group ID must be negative")
	}
	if c.WorkspaceGroupID < 0 {
		t.workspaceGroupID = c.WorkspaceGroupID
		t.groups[c.WorkspaceGroupID] = true
	}
	ownerID := c.OwnerUserID
	if ownerID == 0 {
		ownerID = c.AllowedUserIDs[0]
	} else if ownerID < 0 || !t.users[ownerID] {
		return nil, errors.New("Telegram owner user ID must be in allowed user IDs")
	}
	t.ownerID = ownerID
	return t, nil
}

// ConfigureCommands makes the keyboard commands discoverable in Telegram's
// command menu. Call before Poll; getMe identifies commands addressed to this bot.
func (t *Telegram) ConfigureCommands(ctx context.Context) error {
	var me struct {
		Username string `json:"username"`
	}
	if err := t.api(ctx, "getMe", map[string]any{}, &me); err != nil {
		return err
	}
	if me.Username == "" {
		return errors.New("Telegram bot username missing")
	}
	t.username = me.Username
	commands := []map[string]string{
		{"command": "new", "description": "Начать новый диалог"},
		{"command": "stop", "description": "Остановить текущую работу"},
		{"command": "schedules", "description": "Расписания: /schedules [страница]"},
		{"command": "pause", "description": "Приостановить расписание: /pause ID"},
		{"command": "resume", "description": "Включить расписание: /resume ID"},
	}
	if t.ChatGPT != nil {
		commands = append(commands, map[string]string{"command": "chatgpt", "description": "ChatGPT: вход, модели и статус оплаты"})
	}
	return t.api(ctx, "setMyCommands", map[string]any{"commands": commands}, nil)
}

func (t *Telegram) command(text string) (name string, otherBot bool) {
	text = strings.TrimSpace(text)
	fields := strings.Fields(text)
	if len(fields) == 0 {
		return "", false
	}
	command, username, directed := strings.Cut(fields[0], "@")
	if command != "/new" && command != "/stop" && command != "/schedules" && command != "/pause" && command != "/resume" {
		return "", false
	}
	if (command == "/new" || command == "/stop") && len(fields) != 1 {
		return "", false
	}
	if directed && (t.username == "" || !strings.EqualFold(username, t.username)) {
		return "", true
	}
	return strings.TrimPrefix(command, "/"), false
}

func (t *Telegram) getPollClient() *http.Client {
	t.pollMu.Lock()
	defer t.pollMu.Unlock()
	return t.pollClient
}

// resetPollClient evicts idle connections and rotates to a fresh cloned
// *http.Transport so a timed-out HTTP/2 stream whose async RST_STREAM cleanup
// has not yet released the connection cannot pin the next poll to a dead socket.
func (t *Telegram) resetPollClient(failed *http.Client) {
	failed.CloseIdleConnections()
	t.pollMu.Lock()
	defer t.pollMu.Unlock()
	if t.pollClient != failed {
		return
	}
	tr, ok := failed.Transport.(*http.Transport)
	if !ok || tr == nil {
		return
	}
	next := *failed
	next.Transport = tr.Clone()
	t.pollClient = &next
}

func (t *Telegram) api(ctx context.Context, method string, payload any, out any) error {
	return t.apiWithClient(ctx, t.client, method, payload, out)
}
func (t *Telegram) apiWithClient(ctx context.Context, client *http.Client, method string, payload any, out any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.config.BaseURL+"/bot"+t.config.Token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return errors.New("invalid Telegram request")
	}
	req.Header.Set("Content-Type", "application/json")
	return t.responseWithClient(ctx, client, req, out)
}
func (t *Telegram) response(ctx context.Context, req *http.Request, out any) error {
	return t.responseWithClient(ctx, t.client, req, out)
}
func (t *Telegram) responseWithClient(ctx context.Context, client *http.Client, req *http.Request, out any) error {
	isPoll := client != t.client
	// Telegram can report rate limits and other API errors in either successful or error HTTP responses.
	resp, err := client.Do(req.WithContext(ctx))
	if err != nil {
		if ctx.Err() != nil {
			if isPoll && errors.Is(ctx.Err(), context.DeadlineExceeded) {
				t.resetPollClient(client)
			}
			return ctx.Err()
		}
		if isPoll {
			t.resetPollClient(client)
		}
		return classifyTelegramTransportError(err)
	}
	const maxResponseBytes = 4 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	_ = resp.Body.Close()
	if err != nil {
		if isPoll {
			if ctx.Err() != nil {
				if errors.Is(ctx.Err(), context.DeadlineExceeded) {
					t.resetPollClient(client)
				}
				return ctx.Err()
			}
			t.resetPollClient(client)
		}
		return classifyTelegramTransportError(err)
	}
	if int64(len(data)) > maxResponseBytes {
		return errors.New("upstream response exceeds size limit")
	}
	var envelope struct {
		OK          *bool           `json:"ok"`
		Code        int             `json:"error_code"`
		Description string          `json:"description"`
		Result      json.RawMessage `json:"result"`
		Parameters  struct {
			RetryAfter int `json:"retry_after"`
		} `json:"parameters"`
	}
	if json.Unmarshal(data, &envelope) != nil {
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return &TelegramError{Code: resp.StatusCode, Status: resp.StatusCode}
		}
		return errors.New("invalid Telegram response")
	}
	if envelope.OK == nil {
		return errors.New("invalid Telegram response envelope")
	}
	if !*envelope.OK || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		code := envelope.Code
		if code == 0 {
			code = resp.StatusCode
		}
		description := strings.ToLower(envelope.Description)
		return &TelegramError{Code: code, Status: resp.StatusCode, Description: t.safeAPIDescription(envelope.Description), Rejected: !*envelope.OK, RetryAfter: time.Duration(envelope.Parameters.RetryAfter) * time.Second,
			NotModified:    code == 400 && (strings.Contains(description, "message is not modified") || strings.Contains(description, "topic_not_modified")),
			MessageMissing: code == 400 && (strings.Contains(description, "message to delete not found") || strings.Contains(description, "message to edit not found")),
			ThreadMissing:  code == 400 && (strings.Contains(description, "message thread not found") || strings.Contains(description, "topic_deleted") || strings.Contains(description, "topic_id_invalid"))}
	}
	if out != nil && json.Unmarshal(envelope.Result, out) != nil {
		return errors.New("invalid Telegram result")
	}
	return nil
}

type telegramFile struct {
	Duration int    `json:"duration"`
	ID       string `json:"file_id"`
	Name     string `json:"file_name"`
	MIME     string `json:"mime_type"`
	Size     int64  `json:"file_size"`
}
type telegramMessage struct {
	ID                int64                `json:"message_id"`
	ThreadID          int                  `json:"message_thread_id"`
	IsTopicMessage    bool                 `json:"is_topic_message"`
	Date              int64                `json:"date"`
	Text              string               `json:"text"`
	Caption           string               `json:"caption"`
	ReplyTo           *telegramMessage     `json:"reply_to_message"`
	Quote             *domain.MessageQuote `json:"quote"`
	RichMessage       json.RawMessage      `json:"rich_message"`
	ForumTopicCreated *struct {
		Name string `json:"name"`
	} `json:"forum_topic_created"`
	ForumTopicEdited *struct {
		Name string `json:"name"`
	} `json:"forum_topic_edited"`
	From *struct {
		ID        int64  `json:"id"`
		FirstName string `json:"first_name"`
		LastName  string `json:"last_name"`
		Username  string `json:"username"`
		IsBot     bool   `json:"is_bot"`
	} `json:"from"`
	Chat struct {
		ID    int64  `json:"id"`
		Type  string `json:"type"`
		Title string `json:"title"`
	} `json:"chat"`
	Photo    []telegramFile `json:"photo"`
	Document *telegramFile  `json:"document"`
	Voice    *telegramFile  `json:"voice"`
	Audio    *telegramFile  `json:"audio"`
	Video    *telegramFile  `json:"video"`
}

func telegramMessageText(m *telegramMessage) string {
	if m.Text != "" {
		return m.Text
	}
	if m.Caption != "" {
		return m.Caption
	}
	return messagefmt.RichMessageText(m.RichMessage)
}

func telegramForumTopicName(m *telegramMessage) string {
	if m == nil {
		return ""
	}
	if m.ForumTopicEdited != nil {
		if name := strings.TrimSpace(m.ForumTopicEdited.Name); name != "" {
			return name
		}
	}
	if m.ForumTopicCreated != nil {
		if name := strings.TrimSpace(m.ForumTopicCreated.Name); name != "" {
			return name
		}
	}
	if m.ReplyTo != nil && m.ReplyTo.ForumTopicCreated != nil {
		if name := strings.TrimSpace(m.ReplyTo.ForumTopicCreated.Name); name != "" {
			return name
		}
	}
	return ""
}

func telegramReplyContext(m *telegramMessage) *domain.ReplyContext {
	if m == nil {
		return nil
	}
	reply := &domain.ReplyContext{MessageID: m.ID, Text: telegramMessageText(m)}
	if m.From != nil {
		reply.AuthorID = m.From.ID
		reply.AuthorName = strings.TrimSpace(m.From.FirstName + " " + m.From.LastName)
		reply.AuthorUsername = m.From.Username
		reply.AuthorIsBot = m.From.IsBot
	}
	for _, media := range []struct {
		kind    string
		present bool
	}{
		{"image", len(m.Photo) > 0},
		{"document", m.Document != nil},
		{"voice", m.Voice != nil},
		{"audio", m.Audio != nil},
		{"video", m.Video != nil},
	} {
		if media.present {
			reply.MediaKinds = append(reply.MediaKinds, media.kind)
		}
	}
	return reply
}

func (t *Telegram) Poll(ctx context.Context, offset int64) ([]Update, error) {
	var raw []struct {
		ID       int64                  `json:"update_id"`
		Message  *telegramMessage       `json:"message"`
		Widget   *telegramWidgetQuery   `json:"widget_query"`
		Callback *telegramCallbackQuery `json:"callback_query"`
	}
	err := t.apiWithClient(ctx, t.getPollClient(), "getUpdates", map[string]any{"offset": offset, "limit": 100, "timeout": int(t.config.PollTimeout / time.Second), "allowed_updates": []string{"message", "widget_query", "callback_query"}}, &raw)
	if err != nil {
		return nil, err
	}
	out := make([]Update, 0, len(raw))
	for _, u := range raw {
		update := Update{Offset: u.ID + 1}
		if u.Widget != nil || u.Callback != nil {
			q := widgetQuery(u.Widget, u.Callback)
			// Even rejected queries need an answer to release their spinner.
			if !t.users[q.UserID] {
				q.DataType = false
			}
			update.WidgetQuery = &q
			if u.Callback != nil {
				cb := callbackQuery(u.Callback)
				update.CallbackQuery = &cb
			}
			out = append(out, update)
			continue
		}
		m := u.Message
		if m == nil || m.From == nil || m.From.ID <= 0 {
			out = append(out, update)
			continue
		}
		private := m.Chat.Type == "private"
		isWorkspace := t.workspaceGroupID < 0 && m.Chat.ID == t.workspaceGroupID
		if isWorkspace {
			// Owner workspace supergroup only accepts non-bot messages from the configured owner.
			if m.Chat.Type != "supergroup" || m.From.IsBot || t.ownerID <= 0 || m.From.ID != t.ownerID {
				out = append(out, update)
				continue
			}
		} else {
			if m.From.IsBot && (private || !t.config.AllowBotMessages) {
				out = append(out, update)
				continue
			}
			if (!private && (!t.groups[m.Chat.ID] || (m.Chat.Type != "group" && m.Chat.Type != "supergroup"))) || (private && (m.Chat.ID != m.From.ID || !t.users[m.From.ID])) {
				out = append(out, update)
				continue
			}
		}
		// Ordinary replies can also carry message_thread_id. Only forum topics
		// have a separate conversation and an outgoing delivery thread.
		threadID := 0
		if m.IsTopicMessage {
			threadID = m.ThreadID
		}
		convTitle := m.Chat.Title
		titleFromChat := false
		if threadID > 0 {
			if topicName := telegramForumTopicName(m); topicName != "" {
				convTitle = topicName
			} else {
				titleFromChat = true
			}
		}
		conv := domain.Conversation{Title: convTitle, TitleFromChat: titleFromChat, ChatID: m.Chat.ID, ThreadID: threadID, OwnerID: m.From.ID, Private: private}
		if private {
			conv.ID = fmt.Sprintf("personal:%d", m.From.ID)
		} else {
			conv.ID = fmt.Sprintf("telegram:group:%d:topic:%d", m.Chat.ID, threadID)
		}
		incoming := domain.Incoming{AuthorName: strings.TrimSpace(m.From.FirstName + " " + m.From.LastName), AuthorUsername: m.From.Username, ID: fmt.Sprintf("telegram:%d", u.ID), TelegramMessageID: m.ID, Conversation: conv, Text: telegramMessageText(m), CreatedAt: time.Unix(m.Date, 0).UTC()}
		incoming.ReplyTo = telegramReplyContext(m.ReplyTo)
		incoming.Quote = m.Quote
		if m.ReplyTo != nil && chatGPTCommand(telegramMessageText(m.ReplyTo)) {
			incoming.ReplyTo = nil
			incoming.Quote = nil
		}
		if chatGPTCommand(incoming.Text) {
			fields := strings.Fields(incoming.Text)
			if len(fields) > 0 {
				_, name, directed := strings.Cut(fields[0], "@")
				if directed && (t.username == "" || !strings.EqualFold(name, t.username)) {
					out = append(out, update)
					continue
				}
			}
			incoming.Command = "chatgpt"
			incoming.Text = telegramMessageText(m)
			incoming.ReplyTo = nil
			incoming.Quote = nil
			update.Incoming = &incoming
			out = append(out, update)
			continue
		}
		add := func(f *telegramFile, kind, name, mime string) {
			if f == nil {
				return
			}
			if f.Name != "" {
				name = path.Base(f.Name)
			}
			if f.MIME != "" {
				mime = f.MIME
			}
			incoming.Attachments = append(incoming.Attachments, domain.Attachment{FileID: f.ID, Name: name, MIME: mime, Kind: kind, SizeBytes: f.Size, DurationSeconds: f.Duration})
		}
		if len(m.Photo) > 0 {
			photo := m.Photo[len(m.Photo)-1]
			add(&photo, "image", "photo.jpg", "image/jpeg")
		}
		add(m.Document, "document", "document.bin", "application/octet-stream")
		add(m.Voice, "voice", "voice.ogg", "audio/ogg")
		add(m.Audio, "audio", "audio.mp3", "audio/mpeg")
		add(m.Video, "video", "video.mp4", "video/mp4")
		if len(incoming.Attachments) == 0 {
			command, otherBot := t.command(m.Text)
			if otherBot {
				out = append(out, update)
				continue
			}
			incoming.Command = command
		}
		// Only the immediate reply target is included. Reuse normal attachment
		// download/size limits, while preserving its origin for model attribution.
		if reply := m.ReplyTo; reply != nil && incoming.Command == "" && !chatGPTCommand(telegramMessageText(reply)) {
			start := len(incoming.Attachments)
			if len(reply.Photo) > 0 {
				photo := reply.Photo[len(reply.Photo)-1]
				add(&photo, "image", "photo.jpg", "image/jpeg")
			} else if reply.Document != nil && strings.HasPrefix(reply.Document.MIME, "image/") {
				add(reply.Document, "image", "image.bin", reply.Document.MIME)
			}
			for i := start; i < len(incoming.Attachments); i++ {
				incoming.Attachments[i].ReplyToMessageID = reply.ID
			}
		}
		if incoming.Text != "" || len(incoming.Attachments) > 0 {
			update.Incoming = &incoming
		}
		out = append(out, update)
	}
	return out, nil
}
func (t *Telegram) allowed(c domain.Conversation) bool {
	if c.Private {
		return t.users[c.OwnerID] && c.ChatID == c.OwnerID
	}
	return c.ChatID < 0 && t.groups[c.ChatID]
}
func (t *Telegram) Send(ctx context.Context, c domain.Conversation, text string) (string, error) {
	return t.sendRich(ctx, c, text, "markdown")
}

// SendFormatted sends a durable outbox chunk without parsing its text again.
func (t *Telegram) SendFormatted(ctx context.Context, c domain.Conversation, text string, entities []domain.TextEntity) (string, error) {
	if !t.allowed(c) {
		return "", errors.New("Telegram recipient is not allowed")
	}
	if text == "" || !utf8.ValidString(text) || len(utf16.Encode([]rune(text))) > messagefmt.TextLimit {
		return "", errors.New("Telegram text must contain 1–4096 UTF-16 units and valid UTF-8")
	}
	payload := map[string]any{"chat_id": c.ChatID, "text": text}
	if len(entities) > 0 {
		payload["entities"] = entities
	}
	if c.ThreadID > 0 {
		payload["message_thread_id"] = c.ThreadID
	}
	var result struct {
		ID int64 `json:"message_id"`
	}
	if err := t.api(ctx, "sendMessage", payload, &result); err != nil {
		return "", deliveryError(err)
	}
	if result.ID <= 0 {
		return "", &TelegramDeliveryError{Cause: errors.New("missing message ID"), Unknown: true}
	}
	return strconv.FormatInt(result.ID, 10), nil
}

func (t *Telegram) sendRich(ctx context.Context, c domain.Conversation, text, format string) (string, error) {
	if !t.allowed(c) {
		return "", errors.New("Telegram recipient is not allowed")
	}
	if text == "" {
		return "", errors.New("Telegram message is empty")
	}
	if !utf8.ValidString(text) || utf8.RuneCountInString(text) > 32768 {
		return "", errors.New("Telegram rich text exceeds 32768 characters or is invalid UTF-8")
	}
	payload := map[string]any{"chat_id": c.ChatID, "rich_message": map[string]any{format: text}}
	if c.ThreadID > 0 {
		payload["message_thread_id"] = c.ThreadID
	}
	var result struct {
		ID int64 `json:"message_id"`
	}
	if err := t.api(ctx, "sendRichMessage", payload, &result); err != nil {
		return "", deliveryError(err)
	}
	if result.ID <= 0 {
		return "", &TelegramDeliveryError{Cause: errors.New("missing message ID"), Unknown: true}
	}
	return strconv.FormatInt(result.ID, 10), nil
}

// Typing is ephemeral and must never block or fail a user's actual response.
func (t *Telegram) Typing(ctx context.Context, c domain.Conversation) error {
	if !t.allowed(c) {
		return errors.New("Telegram recipient is not allowed")
	}
	payload := map[string]any{"chat_id": c.ChatID, "action": "typing"}
	if c.ThreadID > 0 {
		payload["message_thread_id"] = c.ThreadID
	}
	return t.api(ctx, "sendChatAction", payload, nil)
}
func (t *Telegram) SendFile(ctx context.Context, c domain.Conversation, name string, data []byte) (string, error) {
	return t.sendUpload(ctx, c, name, data, "document", messagefmt.Message{}, 0)
}

// SendVoice uploads a native voice note as a reply to a message in this chat and topic.
func (t *Telegram) SendVoice(ctx context.Context, c domain.Conversation, replyTo int64, data []byte) (string, error) {
	if replyTo <= 0 {
		return "", errors.New("Telegram voice reply requires a message ID")
	}
	if !validOggOpus(data) {
		return "", errors.New("Telegram voice reply requires complete Ogg/Opus audio")
	}
	return t.sendUpload(ctx, c, "voice.ogg", data, "voice", messagefmt.Message{}, replyTo)
}

// SendArtifact sends one media message. Choose the method before attempting
// delivery; never resend as a document after an ambiguous photo acknowledgement.
func (t *Telegram) SendArtifact(ctx context.Context, c domain.Conversation, artifact domain.Artifact, caption messagefmt.Message) (string, error) {
	if !messagefmt.FitsCaption(caption) {
		return "", errors.New("Telegram media caption exceeds size limit or is invalid UTF-8")
	}
	field := "document"
	if len(artifact.Data) <= 10<<20 {
		config, format, err := image.DecodeConfig(bytes.NewReader(artifact.Data))
		if err == nil && (format == "jpeg" || format == "png") && config.Width > 0 && config.Height > 0 && config.Width+config.Height <= 10000 && max(config.Width, config.Height) <= 20*min(config.Width, config.Height) {
			field = "photo"
		}
	}
	return t.sendUpload(ctx, c, artifact.Name, artifact.Data, field, caption, 0)
}

func (t *Telegram) sendUpload(ctx context.Context, c domain.Conversation, name string, data []byte, field string, caption messagefmt.Message, replyTo int64) (string, error) {
	if !t.allowed(c) {
		return "", errors.New("Telegram recipient is not allowed")
	}
	if int64(len(data)) > t.config.MaxFileBytes {
		return "", errors.New("Telegram file exceeds size limit")
	}
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	_ = w.WriteField("chat_id", strconv.FormatInt(c.ChatID, 10))
	if c.ThreadID > 0 {
		_ = w.WriteField("message_thread_id", strconv.Itoa(c.ThreadID))
	}
	if replyTo > 0 {
		_ = w.WriteField("reply_parameters", fmt.Sprintf(`{"message_id":%d}`, replyTo))
	}
	if caption.Text != "" {
		_ = w.WriteField("caption", caption.Text)
	}
	if len(caption.Entities) > 0 {
		entities, err := json.Marshal(caption.Entities)
		if err != nil {
			return "", err
		}
		_ = w.WriteField("caption_entities", string(entities))
	}
	partHeader := make(textproto.MIMEHeader)
	partHeader.Set("Content-Disposition", multipart.FileContentDisposition(field, path.Base(name)))
	partHeader.Set("Content-Type", "application/octet-stream")
	method := "sendDocument"
	switch field {
	case "photo":
		method = "sendPhoto"
	case "voice":
		method = "sendVoice"
		partHeader.Set("Content-Type", "audio/ogg")
	}
	part, err := w.CreatePart(partHeader)
	if err != nil {
		return "", err
	}
	if _, err = part.Write(data); err != nil {
		return "", err
	}
	if err = w.Close(); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.config.BaseURL+"/bot"+t.config.Token+"/"+method, &body)
	if err != nil {
		return "", errors.New("invalid Telegram request")
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	var out struct {
		ID int64 `json:"message_id"`
	}
	if err = t.response(ctx, req, &out); err != nil {
		return "", deliveryError(err)
	}
	if out.ID <= 0 {
		return "", &TelegramDeliveryError{Cause: errors.New("missing message ID"), Unknown: true}
	}
	return strconv.FormatInt(out.ID, 10), nil
}
func (t *Telegram) Download(ctx context.Context, fileID string) ([]byte, error) {
	var file struct {
		Path string `json:"file_path"`
		Size int64  `json:"file_size"`
	}
	if err := t.api(ctx, "getFile", map[string]string{"file_id": fileID}, &file); err != nil {
		return nil, err
	}
	if file.Size > t.config.MaxFileBytes {
		return nil, errors.New("Telegram file exceeds size limit")
	}
	if file.Path == "" || strings.HasPrefix(file.Path, "/") || strings.Contains(file.Path, "\\") {
		return nil, errors.New("invalid Telegram file path")
	}
	segments := strings.Split(file.Path, "/")
	for i, s := range segments {
		if s == "." || s == ".." || s == "" {
			return nil, errors.New("invalid Telegram file path")
		}
		segments[i] = url.PathEscape(s)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, t.config.BaseURL+"/file/bot"+t.config.Token+"/"+strings.Join(segments, "/"), nil)
	if err != nil {
		return nil, errors.New("invalid Telegram download request")
	}
	resp, err := t.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, classifyTelegramTransportError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Telegram file HTTP status %d", resp.StatusCode)
	}
	return limitedRead(resp.Body, t.config.MaxFileBytes)
}

var _ domain.Messenger = (*Telegram)(nil)

// Keep provider diagnostics bounded and remove the bot credential even if a
// custom Bot API server echoes its request URL. Never log request bodies.
func (t *Telegram) safeAPIDescription(s string) string {
	s = strings.ReplaceAll(s, t.config.Token, "[redacted]")
	s = strings.ToValidUTF8(s, "�")
	if len(s) > 1024 {
		s = s[:1024]
		for !utf8.ValidString(s) {
			s = s[:len(s)-1]
		}
	}
	return s
}
