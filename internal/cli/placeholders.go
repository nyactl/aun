package cli

import (
	"context"
	"errors"
)

func check(_ context.Context, _ environment, _ []string) error {
	return errors.New("check is not available yet")
}

func update(_ context.Context, _ environment, _ []string) error {
	return errors.New("update is not available yet")
}
