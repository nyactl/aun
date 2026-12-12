// Package textlines models a document as lines and changes to it as hunks.
//
// A text is split on "\n" only, so a carriage return stays part of its line
// and Join(Split(text)) returns the text byte for byte.
package textlines

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// Hunk replaces the lines [StartLine, EndLine) of a base text with Lines.
// Hunks in a list are sorted, do not overlap and all refer to the same base.
type Hunk struct {
	StartLine int      `json:"startLine"`
	EndLine   int      `json:"endLine"`
	Lines     []string `json:"lines"`
}

// MarshalJSON writes a hunk without lines as an empty list, never null, so
// peers can iterate Lines without a check.
func (hunk Hunk) MarshalJSON() ([]byte, error) {
	type plain Hunk
	if hunk.Lines == nil {
		hunk.Lines = []string{}
	}
	return json.Marshal(plain(hunk))
}

func Split(text string) []string {
	return strings.Split(text, "\n")
}

func Join(lines []string) string {
	return strings.Join(lines, "\n")
}

// Apply returns base with the hunks applied. It fails when the hunks are not
// sorted, overlap or reach outside base.
func Apply(base []string, hunks []Hunk) ([]string, error) {
	result := make([]string, 0, len(base))
	position := 0
	for _, hunk := range hunks {
		if hunk.StartLine < position || hunk.EndLine < hunk.StartLine || hunk.EndLine > len(base) {
			return nil, fmt.Errorf("hunk [%d, %d) does not fit a text of %d lines at line %d",
				hunk.StartLine, hunk.EndLine, len(base), position)
		}
		result = append(result, base[position:hunk.StartLine]...)
		result = append(result, hunk.Lines...)
		position = hunk.EndLine
	}
	return append(result, base[position:]...), nil
}

// maximumEditDistance bounds the memory of the difference search; texts
// further apart are reported as one replaced range.
const maximumEditDistance = 2000

// Difference returns the hunks that turn from into to, using the Myers
// algorithm on the part between the common prefix and suffix.
func Difference(from, to []string) []Hunk {
	prefix := 0
	for prefix < len(from) && prefix < len(to) && from[prefix] == to[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < len(from)-prefix && suffix < len(to)-prefix &&
		from[len(from)-1-suffix] == to[len(to)-1-suffix] {
		suffix++
	}
	fromMiddle := from[prefix : len(from)-suffix]
	toMiddle := to[prefix : len(to)-suffix]
	if len(fromMiddle) == 0 && len(toMiddle) == 0 {
		return nil
	}
	if len(fromMiddle) == 0 || len(toMiddle) == 0 {
		return []Hunk{{StartLine: prefix, EndLine: prefix + len(fromMiddle), Lines: slices.Clone(toMiddle)}}
	}
	hunks, found := shortestEdit(fromMiddle, toMiddle)
	if !found {
		return []Hunk{{StartLine: prefix, EndLine: prefix + len(fromMiddle), Lines: slices.Clone(toMiddle)}}
	}
	for index := range hunks {
		hunks[index].StartLine += prefix
		hunks[index].EndLine += prefix
	}
	return hunks
}

func shortestEdit(from, to []string) ([]Hunk, bool) {
	limit := min(len(from)+len(to), maximumEditDistance)
	offset := limit + 1
	furthest := make([]int, 2*limit+3)
	var trace [][]int
	for distance := 0; distance <= limit; distance++ {
		trace = append(trace, slices.Clone(furthest))
		for diagonal := -distance; diagonal <= distance; diagonal += 2 {
			var fromIndex int
			if diagonal == -distance ||
				(diagonal != distance && furthest[offset+diagonal-1] < furthest[offset+diagonal+1]) {
				fromIndex = furthest[offset+diagonal+1]
			} else {
				fromIndex = furthest[offset+diagonal-1] + 1
			}
			toIndex := fromIndex - diagonal
			for fromIndex < len(from) && toIndex < len(to) && from[fromIndex] == to[toIndex] {
				fromIndex++
				toIndex++
			}
			furthest[offset+diagonal] = fromIndex
			if fromIndex >= len(from) && toIndex >= len(to) {
				return backtrack(from, to, trace, offset), true
			}
		}
	}
	return nil, false
}

func backtrack(from, to []string, trace [][]int, offset int) []Hunk {
	var reversed []Hunk
	extend := func(start, end int, lines []string) {
		if last := len(reversed) - 1; last >= 0 && reversed[last].StartLine == end {
			reversed[last].StartLine = start
			reversed[last].Lines = append(slices.Clone(lines), reversed[last].Lines...)
			return
		}
		reversed = append(reversed, Hunk{StartLine: start, EndLine: end, Lines: slices.Clone(lines)})
	}
	fromIndex, toIndex := len(from), len(to)
	for distance := len(trace) - 1; distance > 0; distance-- {
		furthest := trace[distance]
		diagonal := fromIndex - toIndex
		var previousDiagonal int
		if diagonal == -distance ||
			(diagonal != distance && furthest[offset+diagonal-1] < furthest[offset+diagonal+1]) {
			previousDiagonal = diagonal + 1
		} else {
			previousDiagonal = diagonal - 1
		}
		previousFrom := furthest[offset+previousDiagonal]
		previousTo := previousFrom - previousDiagonal
		for fromIndex > previousFrom && toIndex > previousTo {
			fromIndex--
			toIndex--
		}
		if fromIndex == previousFrom {
			extend(fromIndex, fromIndex, to[previousTo:toIndex])
		} else {
			extend(previousFrom, fromIndex, nil)
		}
		fromIndex, toIndex = previousFrom, previousTo
	}
	slices.Reverse(reversed)
	return reversed
}
