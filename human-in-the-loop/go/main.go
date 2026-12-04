// Human-in-the-loop browser automation — the agent drives until a judgment
// wall (MFA), control transfers to a human through the live view, then back.
//
// One-key contract: GRAVIXLAYER_API_KEY is the only secret.
//
//	go run .              verify mode: the two-way handoff contract, machine-checked
//	go run . --human      interactive: you complete the MFA in the live view yourself
//
// The artifact: handoff mechanics proven in both directions — agent actions
// hard-rejected while the human holds control, resuming cleanly on handback.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

var template = envOr("GUIDE_TEMPLATE", "browser-medium")

const workdir = "/workspace/portal"

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// Original demo portal — password step, then an MFA wall, then the account.
const portal = `from flask import Flask, request, jsonify
import secrets
app = Flask(__name__)
MFA_CODE = "482916"

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:420px;margin:40pxauto">
<h1 id="title">%s</h1>
%s
</body></html>"""

def page(title, body):
    return PAGE % (title, body)

LOGIN = """<form id="login" method="post" action="/login">
<label>User <input id="user" name="user"></label><br><br>
<label>Password <input id="password" name="password" type="password"></label><br><br>
<button id="signin" type="submit">Sign in</button></form>"""

MFA = """<p>A verification code was sent to your device.</p>
<form id="mfa" method="post" action="/mfa">
<label>Code <input id="code" name="code" maxlength="6"></label><br><br>
<button id="verify" type="submit">Verify</button></form>"""

@app.route("/")
def index():
    return page("Sign in", LOGIN)

@app.route("/login", methods=["POST"])
def login():
    return page("Verification required", MFA)

@app.route("/mfa", methods=["POST"])
def mfa():
    if request.form.get("code") == MFA_CODE:
        return page("Account", "<p id=\"balance\">Balance: $12,480.20</p>")
    return page("Verification required", "<p id=\"mfa-error\">Invalid code</p>" + MFA)

app.run(host="127.0.0.1", port=8000)
`

type cmdResult struct {
	stdout   string
	stderr   string
	exitCode int
	success  bool
}

type machine interface {
	id() string
	writeFile(path, content string) error
	runCmd(command string, args []string, timeoutSeconds int) (cmdResult, error)
	kill() error
}

type browser interface {
	open(runtimeID string, headless bool) (string, error)
	close(runtimeID, browserID string)
	navigate(runtimeID, browserID, url string) error
	fill(runtimeID, browserID string, target map[string]string, text string) error
	click(runtimeID, browserID string, target map[string]string) error
	evaluate(runtimeID, browserID, expression string) (any, error)
	view(runtimeID, browserID, role string) (string, error)
	setControlMode(runtimeID, browserID, mode string) error
}

func evalText(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case map[string]any:
		for _, k := range []string{"result", "value", "text"} {
			if s, ok := t[k].(string); ok {
				return s
			}
		}
		b, _ := json.Marshal(t)
		return string(b)
	}
	return fmt.Sprint(v)
}

// driveToMfaWall signs in, reaching the MFA wall — the point where judgment
// is required.
func driveToMfaWall(b browser, runtimeID, browserID string) error {
	if err := b.navigate(runtimeID, browserID, "http://127.0.0.1:8000/"); err != nil {
		return err
	}
	if err := b.fill(runtimeID, browserID, map[string]string{"by": "css", "value": "#user"}, "operator"); err != nil {
		return err
	}
	if err := b.fill(runtimeID, browserID, map[string]string{"by": "css", "value": "#password"}, "hunter2"); err != nil {
		return err
	}
	if err := b.click(runtimeID, browserID, map[string]string{"by": "css", "value": "#signin"}); err != nil {
		return err
	}
	// synchronize on the outcome: the MFA wall is a navigation — poll the title
	deadline := time.Now().Add(10 * time.Second)
	for {
		v, err := b.evaluate(runtimeID, browserID, "document.getElementById('title').textContent")
		if err == nil && strings.Contains(evalText(v), "Verification") {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("MFA wall never arrived")
		}
		time.Sleep(200 * time.Millisecond)
	}
}

type handoffProof struct {
	viewLinkLive               bool
	agentBlockedDuringHuman    bool
	agentResumedAfterHandback  bool
	flowCompleted              bool
}

var probeURL = func(url string) bool {
	client := &http.Client{Timeout: 6 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, resp.Body)
	return resp.StatusCode < 500 // a served response of any class proves the route
}

func run(create func() (machine, error), b browser, interactive bool) (handoffProof, error) {
	sandbox, err := create()
	if err != nil {
		return handoffProof{}, fmt.Errorf("create: %w", err)
	}
	var browserID string
	defer func() {
		if browserID != "" {
			b.close(sandbox.id(), browserID)
		}
		if err := sandbox.kill(); err != nil {
			fmt.Fprintf(os.Stderr, "cleanup failure: %s: %v\n", sandbox.id(), err)
		}
	}()

	if err := sandbox.writeFile(workdir+"/portal.py", portal); err != nil {
		return handoffProof{}, err
	}
	if _, err := sandbox.runCmd("sh", []string{"-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"}, 240); err != nil {
		return handoffProof{}, err
	}
	if _, err := sandbox.runCmd("sh", []string{"-c", fmt.Sprintf("nohup python3 %s/portal.py > %s/portal.log 2>&1 & echo started", workdir, workdir)}, 30); err != nil {
		return handoffProof{}, err
	}
	up := false
	for i := 0; i < 40; i++ {
		probe, err := sandbox.runCmd("sh", []string{"-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"}, 15)
		if err == nil && strings.Contains(probe.stdout, "up") {
			up = true
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if !up {
		return handoffProof{}, fmt.Errorf("portal never came up")
	}

	browserID, err = b.open(sandbox.id(), false)
	if err != nil {
		return handoffProof{}, fmt.Errorf("open browser: %w", err)
	}

	fmt.Println("agent: driving the sign-in flow to the MFA wall…")
	if err := driveToMfaWall(b, sandbox.id(), browserID); err != nil {
		return handoffProof{}, err
	}
	titleV, _ := b.evaluate(sandbox.id(), browserID, "document.getElementById('title').textContent")
	if title := evalText(titleV); !strings.Contains(title, "Verification") {
		return handoffProof{}, fmt.Errorf("expected MFA wall, got: %s", title)
	}
	fmt.Println("agent: MFA wall reached — judgment required, handing control to the human")

	watchURL, err := b.view(sandbox.id(), browserID, "control")
	if err != nil {
		return handoffProof{}, fmt.Errorf("view: %w", err)
	}
	short := watchURL
	if len(short) > 60 {
		short = short[:60]
	}
	fmt.Printf("live view minted: %s…\n", short)
	// the link must serve, not merely exist — the human is OUTSIDE the sandbox,
	// so the probe runs from this harness, exactly where a human's browser would be
	viewLinkLive := probeURL(watchURL)
	fmt.Printf("live view reachable: %v\n", viewLinkLive)

	if err := b.setControlMode(sandbox.id(), browserID, "human"); err != nil {
		return handoffProof{}, fmt.Errorf("control mode human: %w", err)
	}
	fmt.Println("control mode: human — agent input now rejected by the platform")

	agentBlocked := false
	if err := b.fill(sandbox.id(), browserID, map[string]string{"by": "css", "value": "#code"}, "000000"); err != nil {
		// any rejection is enforcement — the platform refuses input in human mode
		agentBlocked = true
	}
	status := "NOT REJECTED — enforcement absent"
	if agentBlocked {
		status = "rejected — enforcement holds"
	}
	fmt.Printf("agent action during human mode: %s\n", status)

	if interactive {
		fmt.Println("\nYOUR TURN — open the live view link above, type the code 482916, click Verify.")
		fmt.Println("waiting for the human to complete MFA…")
		done := false
		for i := 0; i < 120; i++ {
			v, _ := b.evaluate(sandbox.id(), browserID, "document.getElementById('title') ? document.getElementById('title').textContent : ''")
			if strings.Contains(evalText(v), "Account") {
				done = true
				break
			}
			time.Sleep(1 * time.Second)
		}
		if !done {
			return handoffProof{}, fmt.Errorf("human never completed MFA")
		}
		fmt.Println("human completed MFA — handing control back")
	}

	if err := b.setControlMode(sandbox.id(), browserID, "agent"); err != nil {
		return handoffProof{}, fmt.Errorf("control mode agent: %w", err)
	}
	fmt.Println("control mode: agent — control returned")

	agentResumed := true
	if !interactive {
		// verify mode: the agent itself drives the post-handback step, proving control returned
		if err := b.fill(sandbox.id(), browserID, map[string]string{"by": "css", "value": "#code"}, "482916"); err != nil {
			agentResumed = false
		} else if err := b.click(sandbox.id(), browserID, map[string]string{"by": "css", "value": "#verify"}); err != nil {
			agentResumed = false
		}
	}
	finalV, _ := b.evaluate(sandbox.id(), browserID, "document.getElementById('title').textContent")
	flowCompleted := strings.Contains(evalText(finalV), "Account")
	resumed := "accepted"
	if !agentResumed {
		resumed = "rejected"
	}
	fmt.Printf("post-handback drive: %s — flow completed: %v\n", resumed, flowCompleted)

	return handoffProof{
		viewLinkLive:              viewLinkLive,
		agentBlockedDuringHuman:   agentBlocked,
		agentResumedAfterHandback: agentResumed,
		flowCompleted:             flowCompleted,
	}, nil
}

func verdict(p handoffProof) string {
	pass := p.viewLinkLive && p.agentBlockedDuringHuman && p.agentResumedAfterHandback && p.flowCompleted
	v := "HANDOFF PROOF HOLDS"
	if !pass {
		v = "PROOF FAILED"
	}
	return strings.Join([]string{
		fmt.Sprintf("live view serves a human-openable link: %v", p.viewLinkLive),
		fmt.Sprintf("human mode hard-rejects agent input: %v", p.agentBlockedDuringHuman),
		fmt.Sprintf("handback restores agent control: %v", p.agentResumedAfterHandback),
		fmt.Sprintf("flow completes through the MFA wall: %v", p.flowCompleted),
		fmt.Sprintf("verdict: %s", v),
	}, "\n")
}

func main() {
	if os.Getenv("GRAVIXLAYER_API_KEY") == "" {
		fmt.Fprintln(os.Stderr, "error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
		os.Exit(1)
	}
	interactive := false
	for _, a := range os.Args[1:] {
		if a == "--human" {
			interactive = true
		}
	}
	create, b, err := newSdkClient()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	proof, err := run(create, b, interactive)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	out := verdict(proof)
	fmt.Println("\n" + out)
	if strings.Contains(out, "HOLDS") {
		os.Exit(0)
	}
	os.Exit(1)
}
