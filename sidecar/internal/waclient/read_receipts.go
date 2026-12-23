package waclient

import (
	"context"
	"time"

	"go.mau.fi/whatsmeow/types"
)

type receiptSender func(context.Context, []types.MessageID, time.Time, types.JID, types.JID, ...types.ReceiptType) error

// receiptConnection permite probar el envío de recibos sin WhatsApp.
type receiptConnection interface {
	isConnected() bool
	markRead(context.Context, []types.MessageID, time.Time, types.JID, types.JID, ...types.ReceiptType) error
}

func (w *whatsmeowConnection) markRead(ctx context.Context, ids []types.MessageID, at time.Time, chat, sender types.JID, kind ...types.ReceiptType) error {
	return w.client.MarkRead(ctx, ids, at, chat, sender, kind...)
}

// sendReadBatches es la única vía de envío de vistos. Con las confirmaciones
// apagadas usa read-self: se enteran los dispositivos propios, nunca el contacto.
// Sin dato (nil) se comporta como con ellas encendidas.
func sendReadBatches(ctx context.Context, send receiptSender, batches []*readBatch, chat types.JID, readReceipts *bool) error {
	var kind []types.ReceiptType
	if readReceipts != nil && !*readReceipts {
		kind = []types.ReceiptType{types.ReceiptTypeReadSelf}
	}
	for _, g := range batches {
		for ids := g.ids; len(ids) > 0; {
			n := min(len(ids), 100)
			if err := send(ctx, ids[:n], g.latest, chat, g.sender, kind...); err != nil {
				return err
			}
			ids = ids[n:]
		}
	}
	return nil
}
