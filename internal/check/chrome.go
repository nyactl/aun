package check

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// maximumMessageBytes bounds one message of the DevTools protocol; a file's
// whole text travels in one.
const maximumMessageBytes = 256 << 20

// FindChrome returns the browser to drive: the given path, the one named by
// AUN_CHROME, or the first installed Chrome or Chromium.
func FindChrome(preferred string) (string, error) {
	if preferred == "" {
		preferred = os.Getenv("AUN_CHROME")
	}
	if preferred != "" {
		return exec.LookPath(preferred)
	}
	candidates := []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser"}
	if runtime.GOOS == "darwin" {
		candidates = append([]string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
		}, candidates...)
	}
	for _, candidate := range candidates {
		if path, err := exec.LookPath(candidate); err == nil {
			return path, nil
		}
	}
	return "", errors.New("no Chrome or Chromium found; name one with --chrome or AUN_CHROME")
}

var devtoolsAddress = regexp.MustCompile(`DevTools listening on (ws://\S+)`)

// browser is a headless Chrome with one page, driven over the DevTools
// protocol. Only what the check needs is implemented: navigating and
// evaluating an expression.
type browser struct {
	process    *exec.Cmd
	profile    string
	connection *websocket.Conn
	session    string
	nextCall   int
}

// Chrome launches the Chrome or Chromium binary at path, headless.
func Chrome(path string) Launcher {
	return func(ctx context.Context) (Browser, error) {
		started, err := launch(ctx, path)
		if err != nil {
			return nil, err
		}
		return started, nil
	}
}

func launch(ctx context.Context, chromePath string) (*browser, error) {
	profile, err := os.MkdirTemp("", "aun-check-")
	if err != nil {
		return nil, err
	}
	process := exec.Command(chromePath,
		"--headless=new",
		"--remote-debugging-port=0",
		"--user-data-dir="+profile,
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-extensions",
		"--disable-background-networking",
		"about:blank",
	)
	output, err := process.StderrPipe()
	if err != nil {
		os.RemoveAll(profile)
		return nil, err
	}
	if err := process.Start(); err != nil {
		os.RemoveAll(profile)
		return nil, fmt.Errorf("starting %s: %w", chromePath, err)
	}
	started := &browser{process: process, profile: profile}

	address := make(chan string, 1)
	go func() {
		lines := bufio.NewScanner(output)
		for lines.Scan() {
			if match := devtoolsAddress.FindStringSubmatch(lines.Text()); match != nil {
				address <- match[1]
				break
			}
		}
		// Keep draining so that Chrome never blocks on a full pipe.
		for lines.Scan() {
		}
		close(address)
	}()
	select {
	case found, announced := <-address:
		if !announced {
			started.Close()
			return nil, errors.New("the browser exited without offering its DevTools protocol")
		}
		started.connection, _, err = websocket.Dial(ctx, found, nil)
	case <-time.After(30 * time.Second):
		err = errors.New("the browser did not offer its DevTools protocol in time")
	case <-ctx.Done():
		err = ctx.Err()
	}
	if err != nil {
		started.Close()
		return nil, err
	}
	started.connection.SetReadLimit(maximumMessageBytes)

	var target struct {
		TargetID string `json:"targetId"`
	}
	if err := started.call(ctx, "Target.createTarget", map[string]any{"url": "about:blank"}, &target); err != nil {
		started.Close()
		return nil, err
	}
	var attached struct {
		SessionID string `json:"sessionId"`
	}
	if err := started.call(ctx, "Target.attachToTarget", map[string]any{"targetId": target.TargetID, "flatten": true}, &attached); err != nil {
		started.Close()
		return nil, err
	}
	started.session = attached.SessionID
	return started, nil
}

func (browser *browser) Close() {
	if browser.connection != nil {
		browser.connection.CloseNow()
	}
	if browser.process.Process != nil {
		_ = browser.process.Process.Kill()
		_ = browser.process.Wait()
	}
	os.RemoveAll(browser.profile)
}

type protocolReply struct {
	ID     int             `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// call sends one command and waits for its reply, skipping the events
// Chrome sends in between.
func (browser *browser) call(ctx context.Context, method string, parameters any, result any) error {
	browser.nextCall++
	identifier := browser.nextCall
	command := map[string]any{"id": identifier, "method": method, "params": parameters}
	if browser.session != "" {
		command["sessionId"] = browser.session
	}
	encoded, err := json.Marshal(command)
	if err != nil {
		return err
	}
	if err := browser.connection.Write(ctx, websocket.MessageText, encoded); err != nil {
		return err
	}
	for {
		_, raw, err := browser.connection.Read(ctx)
		if err != nil {
			return err
		}
		var reply protocolReply
		if err := json.Unmarshal(raw, &reply); err != nil || reply.ID != identifier {
			continue
		}
		if reply.Error != nil {
			return fmt.Errorf("%s: %s", method, reply.Error.Message)
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(reply.Result, result)
	}
}

func (browser *browser) Navigate(ctx context.Context, address string) error {
	var navigation struct {
		ErrorText string `json:"errorText"`
	}
	if err := browser.call(ctx, "Page.navigate", map[string]any{"url": address}, &navigation); err != nil {
		return err
	}
	if navigation.ErrorText != "" {
		return errors.New(navigation.ErrorText)
	}
	return nil
}

func (browser *browser) Evaluate(ctx context.Context, expression string, result any) error {
	var evaluation struct {
		Result struct {
			Value json.RawMessage `json:"value"`
		} `json:"result"`
		ExceptionDetails *struct {
			Text      string `json:"text"`
			Exception struct {
				Description string `json:"description"`
			} `json:"exception"`
		} `json:"exceptionDetails"`
	}
	err := browser.call(ctx, "Runtime.evaluate", map[string]any{
		"expression":    expression,
		"awaitPromise":  true,
		"returnByValue": true,
	}, &evaluation)
	if err != nil {
		return err
	}
	if details := evaluation.ExceptionDetails; details != nil {
		return errors.New(strings.TrimSpace(details.Text + " " + details.Exception.Description))
	}
	if result == nil || len(evaluation.Result.Value) == 0 {
		return nil
	}
	return json.Unmarshal(evaluation.Result.Value, result)
}
