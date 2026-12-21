package waclient

import (
	"time"
)

// unreadInterval limita a un recálculo cada 500 ms como máximo.
const unreadInterval = 500 * time.Millisecond

func (c *Client) scheduleUnread() {
	if c.unreadWake == nil {
		return
	}
	c.unreadDirty.Store(true)
	select {
	case c.unreadWake <- struct{}{}:
	default:
	}
}

func (c *Client) unreadLoop() {
	defer close(c.unreadLoopEnd)
	var timer *time.Timer
	var timerC <-chan time.Time
	stopTimer := func() {
		if timer != nil {
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			timer = nil
			timerC = nil
		}
	}
	defer stopTimer()
	for {
		select {
		case <-c.unreadDone:
			return
		default:
		}
		select {
		case <-c.unreadDone:
			return
		case <-c.unreadWake:
			if !c.unreadDirty.Load() {
				continue
			}
			if timer == nil {
				timer = time.NewTimer(c.unreadInterval)
				timerC = timer.C
			}
		case done := <-c.unreadFlush:
			stopTimer()
			c.unreadDirty.Store(false)
			c.publishUnread()
			close(done)
		case <-timerC:
			timer = nil
			timerC = nil
			c.unreadDirty.Store(false)
			c.publishUnread()
			c.unreadRecalcs.Add(1)
		}
	}
}

func (c *Client) publishUnread() {
	if c.chats == nil {
		return
	}
	total, err := c.chats.UnreadTotal()
	if err != nil {
		return
	}
	c.mu.Lock()
	changed := c.lastUnread != total
	c.lastUnread = total
	c.mu.Unlock()
	if changed && c.emitRaw != nil {
		c.emitRaw("unread", map[string]any{"count": total})
	}
}

// flushUnread cancela el temporizador pendiente y publica el total actual.
func (c *Client) flushUnread() {
	if c.unreadFlush == nil {
		return
	}
	done := make(chan struct{})
	select {
	case c.unreadFlush <- done:
		select {
		case <-done:
		case <-c.unreadDone:
		}
	case <-c.unreadDone:
	}
}

func (c *Client) stopUnreadLoop() {
	if c.unreadDone == nil {
		return
	}
	c.unreadStop.Do(func() { close(c.unreadDone) })
	<-c.unreadLoopEnd
}
