package waclient

import "go.mau.fi/whatsmeow/types"

// remoteLogout handles a confirmed revocation without attempting another network logout.
func (c *Client) remoteLogout() error {
	c.client.disconnect()
	if err := c.purgeLocalData(); err != nil {
		return err
	}
	if c.groupAdmins != nil {
		c.groupAdmins.clear()
	}
	c.groups.clear()
	cutForwardBatches()
	if c.syncer != nil {
		c.syncer.ResetAccount()
	}
	c.replaceConnection()
	c.mu.Lock()
	c.profileName = ""
	c.watched = types.JID{}
	c.historyRequested = false
	c.newslettersRequested = false
	c.mu.Unlock()
	c.setState("logged_out")
	c.flushUnread()
	return nil
}

func (c *Client) resetAccountMemory() {
	if c.groupAdmins != nil {
		c.groupAdmins.clear()
	}
	c.groups.clear()
	cutForwardBatches()
	if c.syncer != nil {
		c.syncer.ResetAccount()
	}
	c.mu.Lock()
	c.profileName = ""
	c.watched = types.JID{}
	c.historyRequested = false
	c.newslettersRequested = false
	c.mu.Unlock()
	c.historyMu.Lock()
	c.historyPending = nil
	c.historyAutoDone = nil
	c.historyAutoCount = 0
	c.historyMu.Unlock()
}

// replaceConnection advances the epoch while account work is blocked.
func (c *Client) replaceConnection() {
	c.mu.Lock()
	c.eventEpoch++
	epoch := c.eventEpoch
	c.client = newConnection(c.container, func(event any) { c.onConnectionEvent(epoch, event) })
	c.mu.Unlock()
}
