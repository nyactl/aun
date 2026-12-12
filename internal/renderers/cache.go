// Package renderers manages what browser renderers need from the server:
// downloaded versions kept for offline use, and rendering through a server
// such as Kroki.
package renderers

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"golang.org/x/mod/semver"

	"github.com/nyactl/lantern/internal/catalog"
)

// ErrNotCached reports a renderer version that has not been downloaded.
var ErrNotCached = errors.New("not in the cache")

// maximumPackageBytes bounds a downloaded package, packed and unpacked.
const maximumPackageBytes = 500 << 20

var versionPattern = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z.+-]*$`)

// Cache is the directory of downloaded renderer versions, laid out as
// IDENTIFIER/VERSION/ with the files of the npm package inside.
type Cache struct {
	Directory   string
	RegistryURL string
	Client      *http.Client
}

// Versions returns the cached versions of a renderer, newest first.
func (cache Cache) Versions(identifier string) []string {
	entries, err := os.ReadDir(filepath.Join(cache.Directory, identifier))
	if err != nil {
		return nil
	}
	var versions []string
	for _, entry := range entries {
		if entry.IsDir() && versionPattern.MatchString(entry.Name()) {
			versions = append(versions, entry.Name())
		}
	}
	slices.SortFunc(versions, func(a, b string) int { return semver.Compare("v"+b, "v"+a) })
	return versions
}

// Resolve turns a wanted version into a cached one: the version itself, or
// the newest cached one for "latest".
func (cache Cache) Resolve(identifier, wanted string) (string, error) {
	versions := cache.Versions(identifier)
	if wanted == "latest" && len(versions) > 0 {
		return versions[0], nil
	}
	if slices.Contains(versions, wanted) {
		return wanted, nil
	}
	return "", fmt.Errorf("%s %s is %w; download it with: lantern update %s %s",
		identifier, wanted, ErrNotCached, identifier, wanted)
}

// Files returns the files of all cached versions, rooted at the cache
// directory, for serving them to the page. The directory need not exist.
func (cache Cache) Files() fs.FS {
	return cachedFiles{directory: cache.Directory}
}

type cachedFiles struct{ directory string }

func (files cachedFiles) Open(name string) (fs.File, error) {
	root, err := os.OpenRoot(files.directory)
	if err != nil {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
	defer root.Close()
	return root.Open(name)
}

type packageDocument struct {
	Version string `json:"version"`
	Dist    struct {
		Tarball   string `json:"tarball"`
		Integrity string `json:"integrity"`
	} `json:"dist"`
}

// Download fetches a version of a renderer's package from the registry into
// the cache and returns the version it resolved to. A version that is cached
// already is not fetched again, unless it was asked for as "latest".
func (cache Cache) Download(ctx context.Context, renderer catalog.Renderer, wanted string) (string, error) {
	if !versionPattern.MatchString(wanted) {
		return "", fmt.Errorf("%q is not a version", wanted)
	}
	if wanted != "latest" && slices.Contains(cache.Versions(renderer.Identifier), wanted) {
		return wanted, nil
	}
	var document packageDocument
	address := strings.TrimRight(cache.RegistryURL, "/") + "/" + url.PathEscape(renderer.Package) + "/" + url.PathEscape(wanted)
	if err := cache.fetch(ctx, address, func(body io.Reader) error {
		return json.NewDecoder(body).Decode(&document)
	}); err != nil {
		return "", fmt.Errorf("looking up %s %s: %w", renderer.Package, wanted, err)
	}
	if !versionPattern.MatchString(document.Version) || document.Dist.Tarball == "" {
		return "", fmt.Errorf("the registry's answer for %s %s names no usable version", renderer.Package, wanted)
	}
	if slices.Contains(cache.Versions(renderer.Identifier), document.Version) {
		return document.Version, nil
	}
	expected, err := sha512Of(document.Dist.Integrity)
	if err != nil {
		return "", fmt.Errorf("%s %s: %w", renderer.Package, document.Version, err)
	}

	parent := filepath.Join(cache.Directory, renderer.Identifier)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", err
	}
	staging, err := os.MkdirTemp(parent, ".download-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(staging)
	err = cache.fetch(ctx, document.Dist.Tarball, func(body io.Reader) error {
		digest := sha512.New()
		if err := unpack(io.TeeReader(io.LimitReader(body, maximumPackageBytes), digest), staging); err != nil {
			return err
		}
		if _, err := io.Copy(digest, body); err != nil {
			return err
		}
		if !slices.Equal(digest.Sum(nil), expected) {
			return errors.New("the download does not match the checksum the registry published")
		}
		return nil
	})
	if err != nil {
		return "", fmt.Errorf("downloading %s %s: %w", renderer.Package, document.Version, err)
	}
	if _, err := os.Stat(filepath.Join(staging, filepath.FromSlash(renderer.Entry))); err != nil {
		return "", fmt.Errorf("%s %s has no %s, so lantern cannot load it", renderer.Package, document.Version, renderer.Entry)
	}
	if err := os.Rename(staging, filepath.Join(parent, document.Version)); err != nil {
		return "", err
	}
	return document.Version, nil
}

func (cache Cache) fetch(ctx context.Context, address string, consume func(io.Reader) error) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	client := cache.Client
	if client == nil {
		client = http.DefaultClient
	}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %s", request.URL.Host, response.Status)
	}
	return consume(response.Body)
}

// sha512Of extracts the SHA-512 digest from a subresource integrity string.
func sha512Of(integrity string) ([]byte, error) {
	for _, entry := range strings.Fields(integrity) {
		if encoded, found := strings.CutPrefix(entry, "sha512-"); found {
			return base64.StdEncoding.DecodeString(encoded)
		}
	}
	return nil, errors.New("the registry published no SHA-512 checksum")
}

// unpack extracts an npm package archive into directory. The archive is
// untrusted: entries may only be regular files and directories below the
// archive's single top-level directory.
func unpack(archive io.Reader, directory string) error {
	compressed, err := gzip.NewReader(archive)
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		return err
	}
	defer root.Close()
	files := tar.NewReader(compressed)
	var written int64
	for {
		header, err := files.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		_, name, inside := strings.Cut(filepath.ToSlash(header.Name), "/")
		if !inside || name == "" || !filepath.IsLocal(name) {
			continue
		}
		switch header.Typeflag {
		case tar.TypeDir:
			if err := root.MkdirAll(name, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if written += header.Size; written > maximumPackageBytes {
				return errors.New("the package is larger than lantern accepts")
			}
			if err := root.MkdirAll(filepath.Dir(name), 0o755); err != nil {
				return err
			}
			file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
			if err != nil {
				return err
			}
			_, err = io.Copy(file, files)
			if closeErr := file.Close(); err == nil {
				err = closeErr
			}
			if err != nil {
				return err
			}
		}
	}
}
