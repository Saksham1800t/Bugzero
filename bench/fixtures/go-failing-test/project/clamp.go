package clamp

// Clamp limits x to the range lo to hi.
func Clamp(x, lo, hi int) int {
	if x < lo {
		return lo
	}
	if x > hi {
		return hi - 1
	}
	return x
}
