package linkpreview

import (
	"bytes"
	"io"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
)

func parseHTML(data []byte, contentType string) (string, string, string) {
	r, err := charset.NewReader(bytes.NewReader(data), contentType)
	if err != nil {
		return "", "", ""
	}
	z := html.NewTokenizer(r)
	values := map[string]string{}
	inTitle := false
	for {
		typ := z.Next()
		if typ == html.ErrorToken {
			if z.Err() != io.EOF {
				return "", "", ""
			}
			break
		}
		if typ == html.TextToken && inTitle && values["title"] == "" {
			values["title"] = string(z.Text())
		}
		if typ == html.EndTagToken {
			name, _ := z.TagName()
			if string(name) == "title" {
				inTitle = false
			}
			if string(name) == "head" {
				break
			}
			continue
		}
		if typ != html.StartTagToken && typ != html.SelfClosingTagToken {
			continue
		}
		name, more := z.TagName()
		tag := string(name)
		if tag == "title" {
			inTitle = true
		}
		if tag != "meta" {
			continue
		}
		attrs := map[string]string{}
		for more {
			k, v, m := z.TagAttr()
			attrs[strings.ToLower(string(k))] = string(v)
			more = m
		}
		key := strings.ToLower(attrs["property"])
		if key == "" {
			key = strings.ToLower(attrs["name"])
		}
		if values[key] == "" {
			values[key] = attrs["content"]
		}
	}
	choose := func(keys ...string) string {
		for _, k := range keys {
			if s := strings.TrimSpace(values[k]); s != "" {
				return s
			}
		}
		return ""
	}
	return store.CleanLinkText(choose("og:title", "twitter:title", "title"), store.MaxLinkTitleRunes), store.CleanLinkText(choose("og:description", "twitter:description", "description"), store.MaxLinkDescriptionRunes), choose("og:image", "twitter:image")
}
func thumbnail(data []byte) ([]byte, int, int) {
	return media.LinkJPEG(data)
}
