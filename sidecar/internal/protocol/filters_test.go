package protocol

import "testing"

func TestChatsListAcceptsChannelsAndCommunitiesFilters(t *testing.T) {
	for _, filter := range []string{"channels", "communities"} {
		if err := parseArgs(t, "chats_list", map[string]any{
			"filter": filter, "archived": false, "query": "", "limit": 200, "cursor": nil,
		}); err != nil {
			t.Fatalf("filter %s rejected: %v", filter, err)
		}
	}
	if err := parseArgs(t, "chats_list", map[string]any{
		"filter": "otro", "archived": false, "query": "", "limit": 200, "cursor": nil,
	}); err == nil {
		t.Fatal("invalid filter accepted")
	}
}
