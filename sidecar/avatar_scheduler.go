package main

import "time"

// nextTask reserves a dedicated foreground or background worker. The latter
// waits before taking work, allowing a visible request to promote a queued JID.
func (p *avatarPool) nextTask(background bool) *avatarTask {
	p.mu.Lock()
	defer p.mu.Unlock()
	for {
		if p.closed {
			return nil
		}
		queue := &p.queue
		if background {
			queue = &p.refreshQueue
		}
		if len(*queue) == 0 {
			p.cond.Wait()
			continue
		}
		if background {
			if delay := time.Until(p.nextRefresh); delay > 0 {
				p.mu.Unlock()
				timer := time.NewTimer(delay)
				select {
				case <-timer.C:
				case <-p.stop:
					timer.Stop()
				}
				p.mu.Lock()
				continue
			}
			p.nextRefresh = time.Now().Add(time.Second)
		}
		n := len(*queue) - 1
		task := (*queue)[n]
		(*queue)[n] = nil
		*queue = (*queue)[:n]
		task.active = true
		p.active[task] = true
		return task
	}
}

// promote runs with p.mu held; recent foreground requests are serviced first.
func (p *avatarPool) promote(task *avatarTask) {
	for i, candidate := range p.refreshQueue {
		if candidate == task {
			copy(p.refreshQueue[i:], p.refreshQueue[i+1:])
			last := len(p.refreshQueue) - 1
			p.refreshQueue[last] = nil
			p.refreshQueue = p.refreshQueue[:last]
			task.background = false
			p.queue = append(p.queue, task)
			p.cond.Broadcast()
			return
		}
	}
}

func (p *avatarPool) removeQueued(task *avatarTask) bool {
	for _, queue := range []*[]*avatarTask{&p.queue, &p.refreshQueue} {
		for i, candidate := range *queue {
			if candidate == task {
				copy((*queue)[i:], (*queue)[i+1:])
				last := len(*queue) - 1
				(*queue)[last] = nil
				*queue = (*queue)[:last]
				return true
			}
		}
	}
	return false
}

// queued indica si la tarea sigue esperando en alguna de las colas (con p.mu tomado).
func (p *avatarPool) queued(task *avatarTask) bool {
	for _, queue := range []*[]*avatarTask{&p.queue, &p.refreshQueue} {
		for _, candidate := range *queue {
			if candidate == task {
				return true
			}
		}
	}
	return false
}
