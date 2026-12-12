// Package merge combines two edited versions of a text against the version
// both started from, the way a version control system merges branches.
package merge

import (
	"cmp"
	"slices"

	"github.com/nyactl/lantern/internal/textlines"
)

// Result holds the merged lines. Where both sides changed the same lines in
// different ways, Lines carries the "mine" side and Conflicts counts the place.
type Result struct {
	Lines     []string
	Conflicts int
}

type change struct {
	textlines.Hunk
	mine bool
}

// Three merges mine and theirs, which both derive from base.
func Three(base, mine, theirs []string) Result {
	var changes []change
	for _, hunk := range textlines.Difference(base, mine) {
		changes = append(changes, change{Hunk: hunk, mine: true})
	}
	for _, hunk := range textlines.Difference(base, theirs) {
		changes = append(changes, change{Hunk: hunk})
	}
	slices.SortStableFunc(changes, func(a, b change) int {
		return cmp.Or(cmp.Compare(a.StartLine, b.StartLine), cmp.Compare(a.EndLine, b.EndLine))
	})

	var result Result
	position := 0
	for index := 0; index < len(changes); {
		start, end := changes[index].StartLine, changes[index].EndLine
		next := index + 1
		for next < len(changes) && overlaps(start, end, changes[next].Hunk) {
			end = max(end, changes[next].EndLine)
			next++
		}
		cluster := changes[index:next]
		region := base[start:end]
		mineRegion := applyWithin(base, start, end, cluster, true)
		theirsRegion := applyWithin(base, start, end, cluster, false)

		result.Lines = append(result.Lines, base[position:start]...)
		switch {
		case slices.Equal(mineRegion, region):
			result.Lines = append(result.Lines, theirsRegion...)
		case slices.Equal(theirsRegion, region), slices.Equal(mineRegion, theirsRegion):
			result.Lines = append(result.Lines, mineRegion...)
		default:
			result.Lines = append(result.Lines, mineRegion...)
			result.Conflicts++
		}
		position, index = end, next
	}
	result.Lines = append(result.Lines, base[position:]...)
	return result
}

// overlaps reports whether hunk touches lines of the cluster [start, end).
// Two insertions at the same point overlap too: their order is undecidable.
func overlaps(start, end int, hunk textlines.Hunk) bool {
	if hunk.StartLine < end {
		return true
	}
	return start == end && hunk.StartLine == start && hunk.EndLine == hunk.StartLine
}

func applyWithin(base []string, start, end int, cluster []change, mine bool) []string {
	var region []string
	position := start
	for _, entry := range cluster {
		if entry.mine != mine {
			continue
		}
		region = append(region, base[position:entry.StartLine]...)
		region = append(region, entry.Lines...)
		position = entry.EndLine
	}
	return append(region, base[position:end]...)
}
