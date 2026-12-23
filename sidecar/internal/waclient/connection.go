package waclient

import (
	"context"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store/sqlstore"
)

// connection permite comprobar el ciclo de vinculación sin conexiones reales.
type connection interface {
	hasDevice() bool
	connect(context.Context) error
	disconnect()
	qrChannel(context.Context) (<-chan whatsmeow.QRChannelItem, error)
	pairPhone(context.Context, string) (string, error)
	logout(context.Context) error
	deleteDevice(context.Context) error
}

type whatsmeowConnection struct{ client *whatsmeow.Client }

func (w *whatsmeowConnection) hasDevice() bool                   { return w.client.Store.ID != nil }
func (w *whatsmeowConnection) connect(ctx context.Context) error { return w.client.ConnectContext(ctx) }
func (w *whatsmeowConnection) disconnect()                       { w.client.Disconnect() }
func (w *whatsmeowConnection) qrChannel(ctx context.Context) (<-chan whatsmeow.QRChannelItem, error) {
	return w.client.GetQRChannel(ctx)
}
func (w *whatsmeowConnection) pairPhone(ctx context.Context, phone string) (string, error) {
	return w.client.PairPhone(ctx, phone, true, whatsmeow.PairClientChrome, "Chrome (Linux)")
}
func (w *whatsmeowConnection) logout(ctx context.Context) error { return w.client.Logout(ctx) }
func (w *whatsmeowConnection) deleteDevice(ctx context.Context) error {
	return w.client.Store.Delete(ctx)
}

func newConnection(container *sqlstore.Container, handler func(any)) connection {
	cli := whatsmeow.NewClient(container.NewDevice(), nil)
	cli.EmitAppStateEventsOnFullSync = true
	cli.EnableAutoReconnect = true
	cli.InitialAutoReconnect = true
	configureHistoryDownload(cli)
	configureDelivery(cli)
	cli.AddEventHandler(handler)
	return &whatsmeowConnection{cli}
}
