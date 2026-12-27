package main

import (
	"fmt"
	"math/rand"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Una cadena invalidada no puede dejar pending apuntando a una tarea que ya no
// está en ninguna cola ni colgando de una descarga en vuelo.
func TestInvalidatedChainDoesNotStuckPending(t *testing.T) {
	gate := make(chan struct{})
	started := make(chan struct{}, 8)
	v := "x"
	p := newAvatarPool(func(string) (*string, error) {
		started <- struct{}{}
		<-gate
		return &v, nil
	}, t.TempDir(), 4)
	defer p.close()
	const j = "1@s.whatsapp.net"
	got := make(chan string, 8)
	ask := func(n string) { p.request(j, func(*string, error) { got <- n }) }
	ask("A")
	<-started
	p.invalidate(j)
	ask("B") // encadenada tras A
	p.invalidate(j)
	close(gate)
	<-got
	<-got
	ask("C")
	select {
	case <-got:
	case <-time.After(3 * time.Second):
		p.mu.Lock()
		defer p.mu.Unlock()
		task := p.pending[j]
		if task != nil {
			t.Fatalf("C sin respuesta tras 3 s; pendiente invalidada=%v activa=%v cola=%d", task.invalidated, task.active, len(p.queue))
		}
		t.Fatalf("C sin respuesta tras 3 s; sin tarea pendiente; cola=%d", len(p.queue))
	}
}

// checkAvatarPendingInvariant verifica, con p.mu tomado, que toda entrada de
// pending está en una cola, en vuelo o encadenada a una tarea en vuelo.
func checkAvatarPendingInvariant(t *testing.T, p *avatarPool) {
	t.Helper()
	p.mu.Lock()
	defer p.mu.Unlock()
	reachable := make(map[*avatarTask]bool)
	var add func(task *avatarTask)
	add = func(task *avatarTask) {
		for task != nil && !reachable[task] {
			reachable[task] = true
			task = task.next
		}
	}
	for _, task := range p.queue {
		add(task)
	}
	for _, task := range p.refreshQueue {
		add(task)
	}
	for task := range p.active {
		add(task)
	}
	for jid, task := range p.pending {
		if !reachable[task] {
			t.Fatalf("pending huérfano para %s: invalidada=%v activa=%v cola=%d refresh=%d",
				jid, task.invalidated, task.active, len(p.queue), len(p.refreshQueue))
		}
	}
}

// Muchas operaciones al azar: cada solicitante recibe exactamente una respuesta
// y al final pending queda vacío, también tras cerrar con trabajo en curso.
func TestAvatarPoolRandomOperationsRespondExactlyOnce(t *testing.T) {
	for round := 0; round < 8; round++ {
		pool := newAvatarPool(func(jid string) (*string, error) {
			v := "png:" + jid
			return &v, nil
		}, t.TempDir(), 4)
		jids := []string{
			"1@s.whatsapp.net", "2@s.whatsapp.net", "3@s.whatsapp.net", "4@s.whatsapp.net",
			"5@s.whatsapp.net", "6@s.whatsapp.net", "7@s.whatsapp.net", "8@s.whatsapp.net",
		}
		var mu sync.Mutex
		counts := map[int]int{}
		issued := 0
		var totalIssued atomic.Int64
		issue := func(jid string, respond avatarResponder) {
			mu.Lock()
			id := issued
			issued++
			counts[id] = 0
			totalIssued.Add(1)
			mu.Unlock()
			pool.request(jid, func(png *string, err error) {
				mu.Lock()
				counts[id]++
				mu.Unlock()
				if respond != nil {
					respond(png, err)
				}
			})
		}
		const issuers = 3
		const opsPerIssuer = 140
		var wg sync.WaitGroup
		for g := 0; g < issuers; g++ {
			wg.Add(1)
			go func(g int) {
				defer wg.Done()
				rng := rand.New(rand.NewSource(int64(round*100 + g + 1)))
				blocked := false
				for i := 0; i < opsPerIssuer; i++ {
					jid := jids[rng.Intn(len(jids))]
					switch op := rng.Intn(100); {
					case op < 55:
						issue(jid, nil)
					case op < 70:
						pool.invalidate(jid)
					case op < 78:
						pool.clear()
					case op < 84:
						if blocked {
							pool.unblockAccount()
							blocked = false
						} else {
							pool.blockAccount()
							blocked = true
						}
					default:
						issue(jid, nil)
					}
					if rng.Intn(20) == 0 {
						runtime.Gosched()
					}
					if rng.Intn(17) == 0 {
						checkAvatarPendingInvariant(t, pool)
					}
				}
				if blocked {
					pool.unblockAccount()
				}
			}(g)
		}
		wg.Wait()
		deadline := time.Now().Add(10 * time.Second)
		for {
			mu.Lock()
			pending := 0
			for _, n := range counts {
				if n == 0 {
					pending++
				}
			}
			mu.Unlock()
			if pending == 0 {
				break
			}
			if time.Now().After(deadline) {
				pool.mu.Lock()
				t.Fatalf("ronda %d: %d de %d solicitudes sin respuesta; pending=%d cola=%d refresh=%d",
					round, pending, totalIssued.Load(), len(pool.pending), len(pool.queue), len(pool.refreshQueue))
			}
			time.Sleep(time.Millisecond)
		}
		checkCounts := func(stage string) {
			mu.Lock()
			defer mu.Unlock()
			for id, n := range counts {
				if n != 1 {
					t.Fatalf("ronda %d %s: solicitud %d respondida %d veces", round, stage, id, n)
				}
			}
		}
		checkCounts("antes de cerrar")
		pool.mu.Lock()
		if len(pool.pending) != 0 || len(pool.queue) != 0 || len(pool.refreshQueue) != 0 {
			t.Fatalf("ronda %d: al terminar pending=%d cola=%d refresh=%d",
				round, len(pool.pending), len(pool.queue), len(pool.refreshQueue))
		}
		pool.mu.Unlock()

		// Cerrar con solicitudes en curso: todas reciben exactamente una respuesta.
		for i := 0; i < 24; i++ {
			issue(fmt.Sprintf("close-%d-%d@s.whatsapp.net", round, i), nil)
		}
		pool.close()
		checkCounts("tras cerrar")
		pool.mu.Lock()
		if len(pool.pending) != 0 || len(pool.queue) != 0 || len(pool.refreshQueue) != 0 {
			t.Fatalf("ronda %d: tras cerrar pending=%d cola=%d refresh=%d",
				round, len(pool.pending), len(pool.queue), len(pool.refreshQueue))
		}
		pool.mu.Unlock()
	}
}

func TestClearRespondsOnceToChainedAndQueuedWaiters(t *testing.T) {
	gate := make(chan struct{})
	started := make(chan struct{}, 4)
	v := "x"
	pool := newAvatarPool(func(string) (*string, error) {
		started <- struct{}{}
		<-gate
		return &v, nil
	}, t.TempDir(), 2)
	defer pool.close()
	var mu sync.Mutex
	got := map[string]int{}
	ask := func(jid, name string) {
		pool.request(jid, func(*string, error) {
			mu.Lock()
			got[name]++
			mu.Unlock()
		})
	}
	count := func(name string) int {
		mu.Lock()
		defer mu.Unlock()
		return got[name]
	}
	ask("a", "A")
	<-started
	pool.invalidate("a")
	ask("a", "B") // encadenada tras A
	ask("b", "C")
	ask("c", "D")
	pool.clear()
	deadline := time.Now().Add(time.Second)
	for count("B")+count("C")+count("D") < 3 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if count("B") != 1 || count("C") != 1 || count("D") != 1 || count("A") != 0 {
		t.Fatalf("tras clear: A=%d B=%d C=%d D=%d", count("A"), count("B"), count("C"), count("D"))
	}
	pool.mu.Lock()
	if len(pool.pending) != 0 || len(pool.queue) != 0 || len(pool.refreshQueue) != 0 {
		pool.mu.Unlock()
		t.Fatal("clear dejó trabajo pendiente")
	}
	pool.mu.Unlock()
	close(gate)
	deadline = time.Now().Add(time.Second)
	for count("A") < 1 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if count("A") != 1 || count("B") != 1 || count("C") != 1 || count("D") != 1 {
		t.Fatalf("respuestas finales: A=%d B=%d C=%d D=%d", count("A"), count("B"), count("C"), count("D"))
	}
}

func TestCloseRespondsOnceToChainedAndQueuedWaiters(t *testing.T) {
	gate := make(chan struct{})
	started := make(chan struct{}, 4)
	v := "x"
	pool := newAvatarPool(func(string) (*string, error) {
		started <- struct{}{}
		<-gate
		return &v, nil
	}, t.TempDir(), 2)
	var mu sync.Mutex
	got := map[string]int{}
	ask := func(jid, name string) {
		pool.request(jid, func(*string, error) {
			mu.Lock()
			got[name]++
			mu.Unlock()
		})
	}
	count := func(name string) int {
		mu.Lock()
		defer mu.Unlock()
		return got[name]
	}
	ask("a", "A")
	<-started
	pool.invalidate("a")
	ask("a", "B") // encadenada
	ask("b", "C") // en cola
	closed := make(chan struct{})
	go func() { pool.close(); close(closed) }()
	deadline := time.Now().Add(time.Second)
	for (count("B") < 1 || count("C") < 1) && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if count("B") != 1 || count("C") != 1 || count("A") != 0 {
		close(gate)
		t.Fatalf("tras cerrar: A=%d B=%d C=%d", count("A"), count("B"), count("C"))
	}
	close(gate)
	select {
	case <-closed:
	case <-time.After(2 * time.Second):
		t.Fatal("close no terminó")
	}
	if count("A") != 1 || count("B") != 1 || count("C") != 1 {
		t.Fatalf("respuestas finales: A=%d B=%d C=%d", count("A"), count("B"), count("C"))
	}
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if len(pool.pending) != 0 || len(pool.queue) != 0 || len(pool.refreshQueue) != 0 || len(pool.active) != 0 {
		t.Fatal("tras cerrar quedó trabajo pendiente")
	}
}
