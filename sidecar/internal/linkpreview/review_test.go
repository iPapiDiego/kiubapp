package linkpreview_test

import (
	"net/netip"
	"testing"

	"whatsapp-app/sidecar/internal/linkpreview"
)

func TestPublicIPRejectsTransitionAndDocumentationRanges(t *testing.T) {
	for _, raw := range []string{
		"2002:c0a8:101::1", "2002:7f00:1::1", "2002:808:808::1", // 6to4
		"2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:1ff::1", // 2001::/23
		"3fff::1", "3fff:fff::1", // documentación
		"64:ff9b:1::a00:1", "64:ff9b:1:ffff::1", // NAT64 local
	} {
		if linkpreview.PublicIP(netip.MustParseAddr(raw)) {
			t.Errorf("PublicIP(%s) = true", raw)
		}
	}
}

func TestMixedAnswerNeverMarksThePrivateAddressInAnyOrder(t *testing.T) {
	const private = "10.0.0.5"
	for _, addrs := range [][]string{{private, publicIP}, {publicIP, private}} {
		f := newFakeWeb(t, page(og("title", "Mixto")))
		f.hosts["mixed.test"] = addrs
		p, err := f.fetch("http://mixed.test/")
		for _, dial := range f.dials() {
			if dial != publicIP+":80" {
				t.Errorf("%v: marcó %q", addrs, dial)
			}
		}
		if p != nil && len(f.dials()) == 0 || p == nil && err == nil {
			t.Errorf("%v: preview=%v err=%v dials=%v", addrs, p, err, f.dials())
		}
	}
}
