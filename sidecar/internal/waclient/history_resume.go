package waclient

import (
	"context"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/store"
	chatsync "whatsapp-app/sidecar/internal/sync"
)

// whatsmeow guarda las notificaciones de historial solo en memoria y confirma al
// teléfono antes de descargar: cerrar a mitad perdía el bloque. Aquí se descargan
// a mano, después de persistir la notificación en chats.db.

const (
	historyMaxAttempts = 20
	historyTickEvery   = time.Minute
)

func configureHistoryDownload(cli *whatsmeow.Client) {
	cli.ManualHistorySyncDownload = true
	// El recibo lo enviamos nosotros, ya con la notificación en disco.
	cli.DisableManualHistorySyncReceipt = true
}

// noteHistoryNotification persiste, confirma y encola un aviso de bloque propio.
func (c *Client) noteHistoryNotification(v *events.Message) {
	notif := v.Message.GetProtocolMessage().GetHistorySyncNotification()
	if notif == nil || !v.Info.IsFromMe || c.chats == nil {
		return
	}
	data, err := proto.Marshal(notif)
	if err != nil || c.chats.PutPendingHistory(v.Info.ID, data) != nil {
		return
	}
	if notif.GetSyncType() != waE2E.HistorySyncType_ON_DEMAND {
		_ = c.chats.MarkHistoryBlock(time.Now(), 0)
	}
	c.sendHistoryReceipt(v.Info.ID)
	c.drainHistory()
}

func (c *Client) sendHistoryReceipt(id string) {
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	defer finish()
	if c.historyReceipt != nil {
		c.historyReceipt(ctx, id)
		return
	}
	if cli := c.currentWA(); cli != nil {
		_ = cli.SendProtocolMessageReceipt(ctx, id, types.ReceiptTypeHistorySync)
	}
}

// drainHistory procesa en segundo plano, de uno en uno, los bloques pendientes.
func (c *Client) drainHistory() {
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.historyMu.Lock()
	if c.historyDraining {
		c.historyDrainAgain = true
		c.historyMu.Unlock()
		finish()
		return
	}
	c.historyDraining = true
	c.historyMu.Unlock()
	go func() {
		defer finish()
		for {
			c.drainPendingHistory(ctx)
			c.historyMu.Lock()
			again := c.historyDrainAgain && ctx.Err() == nil
			c.historyDrainAgain = false
			c.historyDraining = again
			c.historyMu.Unlock()
			if !again {
				return
			}
		}
	}()
}

func (c *Client) drainPendingHistory(ctx context.Context) {
	pending, err := c.chats.PendingHistory()
	if err != nil {
		return
	}
	for _, item := range pending {
		conn, ok := c.historyConn()
		if ctx.Err() != nil || !ok || !conn.isConnected() {
			return
		}
		c.processPendingHistory(ctx, item)
	}
}

func (c *Client) processPendingHistory(ctx context.Context, item store.PendingHistory) {
	notif := &waE2E.HistorySyncNotification{}
	if item.Attempts >= historyMaxAttempts || proto.Unmarshal(item.Data, notif) != nil {
		_ = c.chats.DeletePendingHistory(item.ID)
		return
	}
	// Se cuenta antes de procesar para que un bloque que tumbe el proceso no sea eterno.
	_ = c.chats.RetryPendingHistory(item.ID)
	data, err := c.downloadHistory(ctx, notif)
	if err != nil || data == nil || ctx.Err() != nil {
		return
	}
	if !c.syncer.HistoryBlock(&events.HistorySync{Data: data, Notification: notif}) {
		return
	}
	_ = c.chats.DeletePendingHistory(item.ID)
	// whatsmeow guarda nombres y pares número↔LID del bloque sin emitir eventos.
	if data.GetSyncType() != waHistorySync.HistorySync_ON_DEMAND {
		c.scheduleNameRefresh()
	}
	if cli := c.currentWA(); cli != nil && c.historyDownload == nil {
		_ = cli.DeleteMedia(ctx, whatsmeow.MediaHistory, notif.GetDirectPath(), notif.GetFileEncSHA256(), notif.GetEncHandle())
	}
	c.setState(c.State())
}

func (c *Client) downloadHistory(ctx context.Context, notif *waE2E.HistorySyncNotification) (*waHistorySync.HistorySync, error) {
	if c.historyDownload != nil {
		return c.historyDownload(ctx, notif)
	}
	cli := c.currentWA()
	if cli == nil {
		return nil, context.Canceled
	}
	return cli.DownloadHistorySync(ctx, notif, true)
}

// startHistoryTicker mide el tiempo conectado sin bloques y reintenta los pendientes.
func (c *Client) startHistoryTicker() {
	ctx, finish, ok := c.startOperation()
	if !ok {
		return
	}
	c.historyMu.Lock()
	if c.historyTicking {
		c.historyMu.Unlock()
		finish()
		return
	}
	c.historyTicking = true
	c.historyMu.Unlock()
	go func() {
		defer finish()
		defer func() { c.historyMu.Lock(); c.historyTicking = false; c.historyMu.Unlock() }()
		ticker := time.NewTicker(historyTickEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				c.historyTick(historyTickEvery)
			}
		}
	}()
}

func (c *Client) historyTick(elapsed time.Duration) {
	if c.chats == nil || c.State() != "connected" || c.HistoryState() == "complete" {
		return
	}
	before := c.historyOffer()
	_ = c.chats.AddHistoryIdle(elapsed)
	if !before && c.historyOffer() {
		c.setState(c.State())
		return
	}
	if pending, err := c.chats.PendingHistory(); err == nil && len(pending) > 0 {
		c.drainHistory()
	}
}

// historyOffer indica que ya se puede ofrecer volver a vincular: nunca se completó,
// pasaron 30 minutos conectada sin bloques y no queda ninguno por procesar.
func (c *Client) historyOffer() bool {
	if c.chats == nil || c.HistoryState() == "complete" || c.chats.HistoryMeta().Idle < chatsync.HistoryIdleLimit {
		return false
	}
	pending, err := c.chats.PendingHistory()
	return err == nil && len(pending) == 0
}

// StatusData es el contrato de «status» y del evento «state».
func (c *Client) StatusData() map[string]any {
	return c.statusData(c.State())
}

func (c *Client) statusData(state string) map[string]any {
	history := c.HistoryState()
	offer := c.historyOffer()
	data := map[string]any{"state": state, "history": history, "history_offer": offer,
		"history_waiting": history != "complete" && !offer, "history_chats": 0, "history_percent": 0}
	if c.chats != nil {
		data["history_chats"] = c.chats.ChatTotal()
		data["history_percent"] = c.chats.HistoryMeta().Percent
	}
	return data
}
