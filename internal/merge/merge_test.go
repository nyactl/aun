package merge

import (
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
)

func lines(text string) []string {
	return strings.Split(text, " ")
}

func TestThree(t *testing.T) {
	cases := []struct {
		name               string
		base, mine, theirs string
		want               string
		conflicts          int
	}{
		{"no changes", "a b c", "a b c", "a b c", "a b c", 0},
		{"only mine", "a b c", "a X c", "a b c", "a X c", 0},
		{"only theirs", "a b c", "a b c", "a b Y", "a b Y", 0},
		{"separate lines", "a b c d e", "A b c d e", "a b c d E", "A b c d E", 0},
		{"adjacent lines", "a b c", "A b c", "a B c", "A B c", 0},
		{"same change twice", "a b c", "a X c", "a X c", "a X c", 0},
		{"different change of one line", "a b c", "a X c", "a Y c", "a X c", 1},
		{"insertions at different points", "a b c", "a m b c", "a b t c", "a m b t c", 0},
		{"different insertions at one point", "a b", "a m b", "a t b", "a m b", 1},
		{"same insertion at one point", "a b", "a n b", "a n b", "a n b", 0},
		{"deletion against edit elsewhere", "a b c d", "a c d", "a b c D", "a c D", 0},
		{"deletion against edit of the same line", "a b c", "a c", "a B c", "a c", 1},
		{"overlapping ranges", "a b c d e", "a X Y d e", "a b Z W e", "a X Y d e", 1},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			got := Three(lines(testCase.base), lines(testCase.mine), lines(testCase.theirs))
			if strings.Join(got.Lines, " ") != testCase.want || got.Conflicts != testCase.conflicts {
				t.Errorf("got %q with %d conflicts, want %q with %d",
					strings.Join(got.Lines, " "), got.Conflicts, testCase.want, testCase.conflicts)
			}
		})
	}
}

func mutate(random *rand.Rand, base []string, label string) []string {
	result := slices.Clone(base)
	for range random.IntN(3) {
		index := random.IntN(len(result) + 1)
		switch random.IntN(3) {
		case 0:
			result = slices.Insert(result, index, label)
		case 1:
			if index < len(result) && len(result) > 1 {
				result = slices.Delete(result, index, index+1)
			}
		default:
			if index < len(result) {
				result[index] = label
			}
		}
	}
	return result
}

func TestThreeProperties(t *testing.T) {
	random := rand.New(rand.NewPCG(3, 4))
	for range 3000 {
		base := make([]string, 1+random.IntN(12))
		for index := range base {
			base[index] = string(rune('a' + index))
		}
		mine := mutate(random, base, "M")
		theirs := mutate(random, base, "T")

		if got := Three(base, mine, base); got.Conflicts != 0 || !slices.Equal(got.Lines, mine) {
			t.Fatalf("unchanged theirs: got %v, want %v", got, mine)
		}
		if got := Three(base, base, theirs); got.Conflicts != 0 || !slices.Equal(got.Lines, theirs) {
			t.Fatalf("unchanged mine: got %v, want %v", got, theirs)
		}
		if got := Three(base, mine, mine); got.Conflicts != 0 || !slices.Equal(got.Lines, mine) {
			t.Fatalf("identical sides: got %v, want %v", got, mine)
		}

		forward := Three(base, mine, theirs)
		backward := Three(base, theirs, mine)
		if forward.Conflicts != backward.Conflicts {
			t.Fatalf("conflict count depends on the side order for %v / %v / %v", base, mine, theirs)
		}
		if forward.Conflicts == 0 && !slices.Equal(forward.Lines, backward.Lines) {
			t.Fatalf("clean merge depends on the side order: %v against %v", forward.Lines, backward.Lines)
		}
	}
}
