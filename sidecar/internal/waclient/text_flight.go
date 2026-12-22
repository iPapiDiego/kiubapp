package waclient

import "context"

type textFlight struct {
	done   chan struct{}
	result any
	err    error
}

// withTextFlight shares the result of a concurrent attempt using the same ID.
func (c *Client) withTextFlight(ctx context.Context, id string, send func() (any, error)) (any, error) {
	c.textFlightsMu.Lock()
	if c.textFlights == nil {
		c.textFlights = make(map[string]*textFlight)
	}
	if flight := c.textFlights[id]; flight != nil {
		c.textFlightsMu.Unlock()
		select {
		case <-flight.done:
			return flight.result, flight.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	flight := &textFlight{done: make(chan struct{})}
	c.textFlights[id] = flight
	c.textFlightsMu.Unlock()
	flight.result, flight.err = send()
	c.textFlightsMu.Lock()
	delete(c.textFlights, id)
	close(flight.done)
	c.textFlightsMu.Unlock()
	return flight.result, flight.err
}
