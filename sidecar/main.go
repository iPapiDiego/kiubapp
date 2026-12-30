package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync/atomic"
	"syscall"

	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/store"
	"whatsapp-app/sidecar/internal/waclient"
)

func main() {
	syscall.Umask(0o077)
	dir := flag.String("data-dir", "", "private session directory")
	cacheDir := flag.String("cache-dir", "", "private media cache")
	keyFD := flag.Int("key-fd", -1, "inherited key descriptor")
	flag.Parse()
	w := protocol.NewWriter(os.Stdout)
	key, err := readKeyFD(*keyFD)
	if err != nil {
		_ = w.Event("storage_state", map[string]any{"phase": "error", "code": storageErrorCode(err)})
		os.Exit(1)
	}
	var avatarRef atomic.Pointer[avatarPool]
	client, err := waclient.OpenWithKey(*dir, *cacheDir, key, func(event string, data any) {
		if event == "avatar_clear" {
			if pool := avatarRef.Load(); pool != nil {
				pool.blockAccount()
			}
			return
		}
		if event == "avatar_reopen" {
			if pool := avatarRef.Load(); pool != nil {
				pool.unblockAccount()
			}
			return
		}
		if event == "avatar_invalidate" {
			if pool := avatarRef.Load(); pool != nil {
				if fields, ok := data.(map[string]any); ok {
					if jid, ok := fields["jid"].(string); ok {
						pool.invalidate(jid)
						_ = w.Event("avatar_changed", map[string]any{"jid": jid})
					}
				}
			}
			return
		}
		_ = w.Event(event, data)
	})
	clear(key[:])
	if err != nil {
		_ = w.Event("storage_state", map[string]any{"phase": "error", "code": storageErrorCode(err)})
		logTechnical("error", "Could not initialize session store")
		os.Exit(1)
	}
	ready := map[string]any{"phase": "ready"}
	if outcome := client.RestoreOutcome(); outcome != "" {
		ready["restore"] = outcome
	}
	_ = w.Event("storage_state", ready)
	avatars := newAvatarPool(client.Avatar, filepath.Join(*dir, "avatars"), avatarWorkers)
	avatars.fetchContext = client.AvatarWithContext
	avatars.changed = func(jid string) { _ = w.Event("avatar_changed", map[string]any{"jid": jid}) }
	avatarRef.Store(avatars)
	defer avatars.close()
	defer client.Close()
	client.Start()
	err = protocol.ReadLines(os.Stdin, func(line []byte) bool {
		command, problem := protocol.Parse(line)
		if problem != nil {
			_ = w.Failure(command.ID, problem)
			return true
		}
		empty := map[string]any{}
		switch command.Cmd {
		case "privacy_state":
			avatars.clearVolatile()
			client.ClearPrivacyCache()
			_ = w.Success(command.ID, empty)
		case "account_epoch":
			epoch, err := client.AccountEpoch()
			if err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
			} else {
				_ = w.Success(command.ID, map[string]any{"epoch": epoch})
			}
		case "link_preview":
			c := command
			client.BeginLinkPreview(c.URL, c.PreviewRequestID, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "link_preview_cancel":
			client.CancelLinkPreview(command.PreviewRequestID)
			_ = w.Success(command.ID, empty)
		case "status":
			_ = w.Success(command.ID, client.StatusData())
		case "pair_qr", "pair_phone":
			if client.Pair(command.Phone) != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "pair_unavailable", Message: "Pairing unavailable"})
			} else {
				_ = w.Success(command.ID, empty)
			}
		case "chats_list":
			page, err := client.Chats(command.List)
			if err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "invalid_args", Message: "Invalid command arguments"})
			} else {
				_ = w.Success(command.ID, page)
			}
		case "new_chat":
			c := command
			go func() {
				data, err := client.NewChat(c.NewChat)
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			}()
		case "draft_get", "draft_put", "draft_delete":
			data, err := client.Draft(command.Cmd, command.Draft)
			if err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
			} else {
				_ = w.Success(command.ID, data)
			}
		case "quick_replies_list", "quick_reply_save", "quick_reply_delete", "quick_reply_order":
			data, err := client.QuickReply(command.Cmd, command.QuickReply, command.QuickReplyIDs)
			if errors.Is(err, store.ErrQuickReplyFull) {
				_ = w.Failure(command.ID, &protocol.Error{Code: "quick_reply_full", Message: store.ErrQuickReplyFull.Error()})
			} else if err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
			} else {
				_ = w.Success(command.ID, data)
			}
		case "chat_avatar":
			c := command
			avatars.request(c.JID, func(avatar *string, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "avatar_unavailable", Message: "Avatar unavailable"})
				} else {
					_ = w.Success(c.ID, map[string]any{"png": avatar})
				}
			})
		case "chat_action", "chat_info", "chat_avatar_full":
			c := command
			client.BeginChat(c.Cmd, c.Chat, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "person_info", "messages_by_sender", "resolve_mentions":
			c := command
			client.BeginPeople(c.Cmd, c.People, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "edit_message", "delete_message", "pin_message", "message_info", "chat_permissions", "forward_limit":
			c := command
			client.BeginAction(c.Cmd, c.Action, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "forward_message", "forward_blocked":
			c := command
			client.BeginForward(c.Cmd, c.Forward, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "set_presence":
			c := command
			available := c.Conversation.Available != nil && *c.Conversation.Available
			client.BeginSetPresence(available, func(err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, empty)
				}
			})
		case "messages_list", "messages_search", "messages_around", "messages_older", "send_text", "mark_read", "react", "set_typing", "subscribe_presence", "discard_failed", "attachment_lookup":
			c := command
			client.BeginConversation(c.Cmd, c.Conversation, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, &protocol.Error{Code: "operation_failed", Message: "Operation unavailable"})
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "message_thumb", "media_download", "send_media", "send_voice", "gallery_list", "star", "starred_list":
			c := command
			client.BeginMedia(c.Cmd, c.Media, func(data any, err error) {
				if errors.Is(err, waclient.ErrMediaGone) {
					_ = w.Failure(c.ID, &protocol.Error{Code: "media_gone", Message: "Media unavailable on phone"})
				} else if errors.Is(err, waclient.ErrMediaPhoneUnreachable) {
					_ = w.Failure(c.ID, &protocol.Error{Code: "media_phone_unreachable", Message: "Phone unavailable"})
				} else if err != nil {
					_ = w.Failure(c.ID, mediaProblem(err))
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "send_poll", "vote_poll", "send_location", "contacts_preview", "send_contacts", "sticker_list", "sticker_open", "sticker_import", "sticker_set_saved", "sticker_save_message", "send_sticker", "retry_message":
			c := command
			client.BeginSend(c.Cmd, c.Send, func(data any, err error) {
				if err != nil {
					_ = w.Failure(c.ID, mediaProblem(err))
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "profile_get", "profile_qr", "profile_qr_revoke", "profile_set_name", "profile_set_about", "profile_set_photo", "statuses_list", "status_seen", "status_reply", "status_post_text", "communities_list", "calls_list", "calls_chat", "call_reject", "status_post_photo", "status_privacy", "status_delete":
			c := command
			client.BeginF5(c.Cmd, c.F5, func(data any, err error) {
				if errors.Is(err, waclient.ErrUnsupported) {
					_ = w.Failure(c.ID, &protocol.Error{Code: "unsupported", Message: "Unsupported operation"})
				} else if err != nil {
					_ = w.Failure(c.ID, mediaProblem(err))
				} else {
					_ = w.Success(c.ID, data)
				}
			})
		case "clear_media_cache":
			if client.ClearMedia() != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "cache_failed", Message: "Cache unavailable"})
			} else {
				_ = w.Success(command.ID, empty)
			}
		case "free_memory":
			// Solo devuelve al sistema la memoria libre; no cierra ni vacía nada.
			debug.FreeOSMemory()
			_ = w.Success(command.ID, empty)
		case "storage_usage":
			if usage, err := client.StorageUsage(); err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "storage_unavailable", Message: "Storage unavailable"})
			} else {
				_ = w.Success(command.ID, usage)
			}
		case "logout":
			err := client.BeginLogout(func(err error) {
				if data, problem := logoutReply(err); problem != nil {
					_ = w.Failure(command.ID, problem)
				} else {
					_ = w.Success(command.ID, data)
				}
			})
			if err != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "logout_busy", Message: "Logout already in progress"})
			}
		case "shutdown":
			_ = w.Success(command.ID, empty)
			return false
		}
		return true
	})
	if err != nil {
		_ = w.Failure("", &protocol.Error{Code: "line_too_large", Message: "Command exceeds size limit"})
	}
}

// logoutReply traduce el cierre: remote=false indica que solo se borró este equipo.
func logoutReply(err error) (map[string]any, *protocol.Error) {
	switch {
	case err == nil:
		return map[string]any{"remote": true}, nil
	case errors.Is(err, waclient.ErrLogoutTimeout), errors.Is(err, waclient.ErrRemoteLogout):
		return map[string]any{"remote": false}, nil
	case errors.Is(err, waclient.ErrLocalDelete):
		return nil, &protocol.Error{Code: "local_delete_failed", Message: "Local session deletion failed"}
	default:
		return nil, &protocol.Error{Code: "logout_failed", Message: "Logout failed"}
	}
}
func logTechnical(level, message string) {
	levels := map[string]int{"debug": 0, "info": 1, "warn": 2, "error": 3, "off": 4}
	configured, ok := levels[strings.ToLower(os.Getenv("WA_SIDECAR_LOG"))]
	if !ok {
		configured = 2
	}
	if levels[level] >= configured {
		_, _ = fmt.Fprintln(os.Stderr, level+": "+message)
	}
}
