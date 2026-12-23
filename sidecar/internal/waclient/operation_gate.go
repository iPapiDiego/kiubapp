package waclient

import (
	"context"
	"errors"
	"sync"
	"time"
)

// operationGate prevents new account work while cancellation and cleanup run.
type operationGate struct {
	mu      sync.Mutex
	parent  context.Context
	ctx     context.Context
	cancel  context.CancelFunc
	blocked bool
	active  int
	drained chan struct{}
}

func newOperationGate(parent context.Context) *operationGate {
	ctx, cancel := context.WithCancel(parent)
	drained := make(chan struct{})
	close(drained)
	return &operationGate{parent: parent, ctx: ctx, cancel: cancel, drained: drained}
}
func (g *operationGate) start() (context.Context, func(), bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.blocked || g.ctx.Err() != nil {
		return nil, nil, false
	}
	if g.active == 0 {
		g.drained = make(chan struct{})
	}
	g.active++
	var once sync.Once
	return g.ctx, func() {
		once.Do(func() {
			g.mu.Lock()
			defer g.mu.Unlock()
			g.active--
			if g.active == 0 {
				close(g.drained)
			}
		})
	}, true
}
func (g *operationGate) block() <-chan struct{} {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.blocked = true
	g.cancel()
	return g.drained
}
func (g *operationGate) stop(timeout time.Duration) error {
	drained := g.block()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-drained:
		return nil
	case <-timer.C:
		return errors.New("operation drain timed out")
	}
}
func (g *operationGate) reset() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.active != 0 {
		return
	}
	g.ctx, g.cancel = context.WithCancel(g.parent)
	g.blocked = false
}

// idle se cierra cuando no queda ninguna operación en curso.
func (g *operationGate) idle() <-chan struct{} {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.drained
}

// reopen admite operaciones nuevas aunque alguna cancelada no haya terminado;
// las rezagadas conservan su contexto cancelado.
func (g *operationGate) reopen() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.cancel()
	g.ctx, g.cancel = context.WithCancel(g.parent)
	g.blocked = false
}

// startOperation registers a worker before Close can wait for it.
func (c *Client) startOperation() (context.Context, func(), bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closing {
		return nil, nil, false
	}
	ctx, release, ok := c.operations.start()
	if !ok {
		return nil, nil, false
	}
	c.wg.Add(1)
	return ctx, func() { release(); c.wg.Done() }, true
}
