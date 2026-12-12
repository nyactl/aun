package textlines

import (
	"math/rand/v2"
	"slices"
	"testing"
)

func TestSplitJoinIsByteExact(t *testing.T) {
	for _, text := range []string{"", "\n", "a", "a\n", "a\r\nb\n", "\n\n", "a\n\nb", "tab\there  \n"} {
		if got := Join(Split(text)); got != text {
			t.Errorf("Join(Split(%q)) = %q", text, got)
		}
	}
}

func TestApplyRejectsHunksThatDoNotFit(t *testing.T) {
	base := []string{"a", "b"}
	for _, hunks := range [][]Hunk{
		{{StartLine: 1, EndLine: 3}},
		{{StartLine: 2, EndLine: 1}},
		{{StartLine: 1, EndLine: 2}, {StartLine: 0, EndLine: 1}},
	} {
		if _, err := Apply(base, hunks); err == nil {
			t.Errorf("Apply(%v) succeeded", hunks)
		}
	}
}

func TestDifferenceExamples(t *testing.T) {
	cases := []struct {
		from, to []string
		want     []Hunk
	}{
		{[]string{"a"}, []string{"a"}, nil},
		{[]string{"a", "b"}, []string{"a", "x", "b"}, []Hunk{{1, 1, []string{"x"}}}},
		{[]string{"a", "b", "c"}, []string{"a", "c"}, []Hunk{{1, 2, []string{}}}},
		{
			[]string{"a", "b", "c", "d", "e"}, []string{"A", "b", "c", "d", "E"},
			[]Hunk{{0, 1, []string{"A"}}, {4, 5, []string{"E"}}},
		},
	}
	for _, testCase := range cases {
		got := Difference(testCase.from, testCase.to)
		if !slices.EqualFunc(got, testCase.want, func(a, b Hunk) bool {
			return a.StartLine == b.StartLine && a.EndLine == b.EndLine && slices.Equal(a.Lines, b.Lines)
		}) {
			t.Errorf("Difference(%v, %v) = %v, want %v", testCase.from, testCase.to, got, testCase.want)
		}
	}
}

func randomLines(random *rand.Rand, count int) []string {
	alphabet := []string{"", "a", "b", "c", "d", "  ", "x\r"}
	lines := make([]string, count)
	for index := range lines {
		lines[index] = alphabet[random.IntN(len(alphabet))]
	}
	return lines
}

func TestDifferenceAppliesBackForRandomTexts(t *testing.T) {
	random := rand.New(rand.NewPCG(1, 2))
	for range 2000 {
		from := randomLines(random, 1+random.IntN(30))
		to := randomLines(random, 1+random.IntN(30))
		hunks := Difference(from, to)
		got, err := Apply(from, hunks)
		if err != nil {
			t.Fatalf("Apply failed for %v -> %v: %v", from, to, err)
		}
		if !slices.Equal(got, to) {
			t.Fatalf("Apply(Difference(%v, %v)) = %v", from, to, got)
		}
	}
}

func TestDifferenceFallsBackBeyondTheEditDistanceLimit(t *testing.T) {
	from := make([]string, maximumEditDistance+10)
	to := make([]string, maximumEditDistance+10)
	for index := range from {
		from[index] = "from"
		to[index] = "to"
	}
	hunks := Difference(from, to)
	if len(hunks) != 1 {
		t.Fatalf("got %d hunks, want one replaced range", len(hunks))
	}
	got, _ := Apply(from, hunks)
	if !slices.Equal(got, to) {
		t.Fatal("fallback hunk does not produce the target")
	}
}
