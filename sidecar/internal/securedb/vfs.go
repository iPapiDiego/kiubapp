package securedb

import (
	"errors"
	"os"

	"github.com/ncruces/go-sqlite3/util/vfsutil"
	"github.com/ncruces/go-sqlite3/vfs"
	"github.com/ncruces/go-sqlite3/vfs/adiantum"
)

// privateVFS creates SQLite files with private permissions before opening them.
type privateVFS struct{ vfs.VFS }

func (p privateVFS) OpenFilename(name *vfs.Filename, flags vfs.OpenFlag) (vfs.File, vfs.OpenFlag, error) {
	if name != nil && flags&vfs.OPEN_CREATE != 0 {
		f, err := os.OpenFile(name.String(), os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
		if err == nil {
			_ = f.Close()
		} else if !errors.Is(err, os.ErrExist) {
			return nil, flags, err
		}
	}
	return vfsutil.WrapOpenFilename(p.VFS, name, flags)
}
func init() {
	base := privateVFS{vfs.Find("")}
	vfs.Register("kiubapp-private", base)
	vfs.Register("kiubapp-adiantum", adiantum.Wrap(base, nil))
}
