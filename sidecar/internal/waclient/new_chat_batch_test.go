package waclient

import (
	"context"
	"fmt"
	"testing"

	"go.mau.fi/whatsmeow"
	wmstore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
)

type batchContacts struct {
	wmstore.ContactStore
	data  map[types.JID]types.ContactInfo
	calls int
}

func (s *batchContacts) GetAllContacts(context.Context) (map[types.JID]types.ContactInfo, error) {
	s.calls++
	return s.data, nil
}

type batchLIDs struct {
	wmstore.LIDStore
	fills, batches, singles, cachedReads int
}

func (s *batchLIDs) FillCache(context.Context) error { s.fills++; return nil }
func (s *batchLIDs) GetManyLIDsForPNs(context.Context, []types.JID) (map[types.JID]types.JID, error) {
	s.batches++
	return nil, nil
}
func (s *batchLIDs) GetLIDForPN(context.Context, types.JID) (types.JID, error) {
	s.singles++
	return types.JID{}, nil
}
func (s *batchLIDs) GetPNForLID(context.Context, types.JID) (types.JID, error) {
	s.cachedReads++
	return types.JID{}, nil
}
func TestNewChatBatch5000Contacts(t *testing.T) {
	source := &batchContacts{data: make(map[types.JID]types.ContactInfo, 5000)}
	for i := 0; i < 5000; i++ {
		server := types.DefaultUserServer
		if i >= 2500 {
			server = types.HiddenUserServer
		}
		source.data[types.NewJID(fmt.Sprintf("519%08d", i), server)] = types.ContactInfo{FullName: "Contacto"}
	}
	lids := &batchLIDs{}
	own := types.NewJID("51999999999", types.DefaultUserServer)
	cli := &whatsmeow.Client{Store: &wmstore.Device{ID: &own, Contacts: source, LIDs: lids}}
	result, err := (&Client{}).newChatContacts(context.Background(), cli)
	if err != nil || len(result.Contacts) != 5001 || source.calls != 1 || lids.fills != 1 || lids.batches != 1 || lids.singles != 0 || lids.cachedReads != 2500 {
		t.Fatal("contacts were not loaded in batches")
	}
}
