package store

import (
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func TestChatClassification(t *testing.T) {
	channel := Chat{JID: "1@newsletter", Kind: "channel"}
	if !IsChannelChat(channel) || IsCommunityChat(channel) {
		t.Fatal("channel classification")
	}
	community := Chat{JID: "10@g.us", Kind: "group", IsCommunity: true}
	if !IsCommunityChat(community) || IsChannelChat(community) {
		t.Fatal("community classification")
	}
	group := Chat{JID: "11@g.us", Kind: "group", CommunityJID: "10@g.us", IsAnnouncement: true}
	if !IsCommunityChat(group) || IsChannelChat(group) {
		t.Fatal("community group classification")
	}
	normal := Chat{JID: "12@g.us", Kind: "group"}
	if IsCommunityChat(normal) || IsChannelChat(normal) {
		t.Fatal("normal group classification")
	}
}

func TestDefaultFiltersExcludeChannelsAndCommunities(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	type seed struct {
		jid string
		fn  func(*Chat)
	}
	seeds := []seed{
		{"1@newsletter", func(c *Chat) {
			c.Name = "Canal UFC"
			c.Last = &Last{Preview: "pelea", Timestamp: 50, ID: "c1"}
			c.Unread = 3
		}},
		{"2@newsletter", func(c *Chat) { c.Name = "Canal vacío" }},
		{"10@g.us", func(c *Chat) {
			c.Name = "Comunidad Costa"
			c.IsCommunity = true
			c.Last = &Last{Preview: "hola", Timestamp: 60, ID: "m1"}
			c.Unread = 2
		}},
		{"11@g.us", func(c *Chat) {
			c.Name = "Avisos Costa"
			c.CommunityJID = "10@g.us"
			c.IsAnnouncement = true
			c.Last = &Last{Preview: "aviso", Timestamp: 70, ID: "m2"}
			c.Unread = 4
		}},
		{"12@g.us", func(c *Chat) {
			c.Name = "Grupo normal con mensajes"
			c.Last = &Last{Preview: "hola", Timestamp: 40, ID: "m3"}
			c.Pinned = true
		}},
		{"13@g.us", func(c *Chat) { c.Name = "Grupo normal vacío"; c.Pinned = true }},
		{"1@s.whatsapp.net", func(c *Chat) { c.Name = "Ana Directa"; c.Last = &Last{Preview: "hey", Timestamp: 30, ID: "m4"} }},
		{"20@newsletter", func(c *Chat) {
			c.Name = "Canal archivado"
			c.Last = &Last{Preview: "viejo", Timestamp: 20, ID: "m5"}
			c.Archived = true
		}},
		{"21@g.us", func(c *Chat) {
			c.Name = "Grupo comunidad archivado"
			c.CommunityJID = "10@g.us"
			c.Last = &Last{Preview: "viejo", Timestamp: 20, ID: "m6"}
			c.Archived = true
		}},
	}
	for _, item := range seeds {
		if _, err = s.Update(item.jid, item.fn); err != nil {
			t.Fatal(err)
		}
	}

	page, err := s.List(Query{Filter: "all", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, chat := range page.Chats {
		seen[chat.JID] = true
		if IsChannelChat(chat) || IsCommunityChat(chat) {
			t.Fatalf("chat fuera de Chats: %+v", chat)
		}
	}
	if seen["1@newsletter"] || seen["2@newsletter"] || seen["10@g.us"] || seen["11@g.us"] {
		t.Fatalf("canal o comunidad en Chats: %+v", page.Chats)
	}
	if !seen["12@g.us"] || !seen["13@g.us"] || !seen["1@s.whatsapp.net"] {
		t.Fatalf("faltan chats normales: %+v", page.Chats)
	}
	if page.Chats[len(page.Chats)-1].JID != "13@g.us" {
		t.Fatalf("grupo normal vacío debe ir al final: %+v", page.Chats)
	}

	search, err := s.List(Query{Filter: "all", Query: "ufc", Limit: 50})
	if err != nil || len(search.Chats) != 0 {
		t.Fatalf("buscar en Chats no debe traer canales: %+v, %v", search.Chats, err)
	}
	communitySearch, err := s.List(Query{Filter: "all", Query: "costa", Limit: 50})
	if err != nil || len(communitySearch.Chats) != 0 {
		t.Fatalf("buscar en Chats no debe traer comunidades: %+v, %v", communitySearch.Chats, err)
	}

	channels, err := s.List(Query{Filter: "channels", Limit: 50})
	if err != nil || len(channels.Chats) != 2 {
		t.Fatalf("canales: %+v, %v", channels.Chats, err)
	}
	for _, chat := range channels.Chats {
		if !IsChannelChat(chat) {
			t.Fatalf("no es canal: %+v", chat)
		}
	}
	communities, err := s.List(Query{Filter: "communities", Limit: 50})
	if err != nil || len(communities.Chats) != 2 {
		t.Fatalf("comunidades: %+v, %v", communities.Chats, err)
	}
	for _, chat := range communities.Chats {
		if !IsCommunityChat(chat) {
			t.Fatalf("no es comunidad: %+v", chat)
		}
	}

	archived, err := s.List(Query{Filter: "all", Archived: true, Limit: 50})
	if err != nil || len(archived.Chats) != 2 {
		t.Fatalf("archivados deben conservar canal y grupo de comunidad: %+v, %v", archived.Chats, err)
	}
	archivedSeen := map[string]bool{}
	for _, chat := range archived.Chats {
		archivedSeen[chat.JID] = true
	}
	if !archivedSeen["20@newsletter"] || !archivedSeen["21@g.us"] {
		t.Fatalf("archivados incompletos: %+v", archived.Chats)
	}

	unread, err := s.List(Query{Filter: "unread", Limit: 50})
	if err != nil || len(unread.Chats) != 0 {
		t.Fatalf("no leídos de Chats no debe incluir canales/comunidades: %+v, %v", unread.Chats, err)
	}
}

func TestChannelsAndCommunitiesPagination(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i, jid := range []string{"1@newsletter", "2@newsletter", "3@newsletter"} {
		if _, err = s.Update(jid, func(c *Chat) {
			c.Name = "Canal " + string(rune('A'+i))
			c.Last = &Last{Preview: "x", Timestamp: int64(10 + i), ID: "m" + string(rune('0'+i))}
		}); err != nil {
			t.Fatal(err)
		}
	}
	for i, jid := range []string{"10@g.us", "11@g.us", "12@g.us"} {
		if _, err = s.Update(jid, func(c *Chat) {
			c.Name = "Comunidad " + string(rune('A'+i))
			c.IsCommunity = true
			c.Last = &Last{Preview: "x", Timestamp: int64(20 + i), ID: "c" + string(rune('0'+i))}
		}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		filter string
		want   []string
	}{
		{"channels", []string{"3@newsletter", "2@newsletter", "1@newsletter"}},
		{"communities", []string{"12@g.us", "11@g.us", "10@g.us"}},
	} {
		var got []string
		var cursor *string
		for pageNo := 0; pageNo < 5; pageNo++ {
			page, listErr := s.List(Query{Filter: tc.filter, Limit: 1, Cursor: cursor})
			if listErr != nil {
				t.Fatal(listErr)
			}
			for _, chat := range page.Chats {
				got = append(got, chat.JID)
			}
			if page.NextCursor == nil {
				break
			}
			cursor = page.NextCursor
		}
		if len(got) != len(tc.want) {
			t.Fatalf("%s paginado = %v, quiero %v", tc.filter, got, tc.want)
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Fatalf("%s orden = %v, quiero %v", tc.filter, got, tc.want)
			}
		}
	}
}

func TestApplyGroupInfoSetsAndClearsCommunity(t *testing.T) {
	parent := types.NewJID("10", types.GroupServer)
	c := Chat{Kind: "group"}
	ApplyGroupInfo(&c, parent, false, true)
	if c.CommunityJID != "10@g.us" || !c.IsAnnouncement || c.IsCommunity {
		t.Fatalf("grupo de comunidad: %+v", c)
	}
	ApplyGroupInfo(&c, parent, false, false)
	if c.CommunityJID != "10@g.us" || c.IsAnnouncement {
		t.Fatalf("grupo normal en comunidad: %+v", c)
	}
	ApplyGroupInfo(&c, types.JID{}, true, false)
	if !c.IsCommunity || c.CommunityJID != "" || c.IsAnnouncement {
		t.Fatalf("comunidad padre: %+v", c)
	}
	ApplyGroupInfo(&c, types.JID{}, false, false)
	if c.IsCommunity || c.CommunityJID != "" || c.IsAnnouncement {
		t.Fatalf("grupo normal tras salir: %+v", c)
	}
}
