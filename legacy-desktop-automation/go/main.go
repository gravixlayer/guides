// Legacy desktop-app automation (Linux): the computer-use pillar.
// Physical proof: injected keystrokes land in a terminal's stdin and come
// back verifiable in a file. Same guide as typescript/ and python/.
package main

import (
	"fmt"
	"strings"
	"time"
)

const probeString = "gravix-legacy-desktop-proof"
const outputPath = "/workspace/typed.txt"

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

// displayService is the verified client-level display contract.
type displayService interface {
	enable(runtimeID string) error
	status(runtimeID string) (string, error)
	typeText(runtimeID, text string) error
	press(runtimeID, key string) error
	screenshot(runtimeID string) (string, error)
}

// discoverTerminal probes which terminal the desktop image actually ships.
func discoverTerminal(m machine) (string, error) {
	probe, err := m.runCmd("sh", []string{"-c",
		"for t in xterm xfce4-terminal gnome-terminal lxterminal mate-terminal; do command -v $t 2>/dev/null && break; done"}, 20)
	if err != nil {
		return "", err
	}
	terminal := strings.TrimSpace(strings.Split(probe.stdout, "\n")[0])
	if !probe.success || terminal == "" {
		return "", fmt.Errorf("no terminal application found in the desktop image")
	}
	return terminal, nil
}

type injectionProof struct {
	typed   string
	echoed  string
	matches bool
}

// proveInputInjection types into a real desktop application and reads the bytes back.
func proveInputInjection(display displayService, m machine) (injectionProof, error) {
	// the desktop agent boots asynchronously after the runtime starts — synchronize on it
	deadline := time.Now().Add(90 * time.Second)
	for {
		err := display.enable(m.id())
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			return injectionProof{}, fmt.Errorf("display enable: %w", err)
		}
		time.Sleep(3 * time.Second)
	}
	status, err := display.status(m.id())
	if err != nil {
		return injectionProof{}, err
	}
	lower := strings.ToLower(status)
	if !strings.Contains(lower, "enabled") && !strings.Contains(lower, "running") && !strings.Contains(lower, "active") && !strings.Contains(lower, "true") {
		return injectionProof{}, fmt.Errorf("desktop never enabled: %.200s", status)
	}

	terminal, err := discoverTerminal(m)
	if err != nil {
		return injectionProof{}, err
	}

	if _, err := m.runCmd("sh", []string{"-c",
		fmt.Sprintf(`nohup %s -e "sh -c 'cat > %s'" > /dev/null 2>&1 &`, terminal, outputPath)}, 15); err != nil {
		return injectionProof{}, err
	}
	time.Sleep(4 * time.Second)
	if err := display.typeText(m.id(), probeString); err != nil {
		return injectionProof{}, err
	}
	if err := display.press(m.id(), "enter"); err != nil {
		return injectionProof{}, err
	}

	echoed := ""
	for attempt := 0; attempt < 20; attempt++ {
		read, err := m.runCmd("cat", []string{outputPath}, 15)
		if err != nil {
			return injectionProof{}, err
		}
		echoed = strings.TrimSpace(read.stdout)
		if strings.Contains(echoed, probeString) {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	return injectionProof{typed: probeString, echoed: echoed, matches: strings.Contains(echoed, probeString)}, nil
}

type visualEvidence struct {
	beforeBytes int
	afterBytes  int
	differs     bool
}

// captureVisualEvidence compares screenshot content before and after interaction.
func captureVisualEvidence(display displayService, m machine) (visualEvidence, error) {
	before, err := display.screenshot(m.id())
	if err != nil {
		return visualEvidence{}, err
	}
	if err := display.typeText(m.id(), "--visual-evidence-marker"); err != nil {
		return visualEvidence{}, err
	}
	time.Sleep(1 * time.Second)
	after, err := display.screenshot(m.id())
	if err != nil {
		return visualEvidence{}, err
	}
	return visualEvidence{beforeBytes: len(before), afterBytes: len(after), differs: before != after}, nil
}

func renderReport(proof injectionProof, visual visualEvidence, wallSeconds float64) string {
	verdict := "PROOF FAILED"
	if proof.matches {
		verdict = "PROOF HOLDS"
	}
	changed := "UNCHANGED"
	if visual.differs {
		changed = "changed"
	}
	return strings.Join([]string{
		fmt.Sprintf("input injection: typed \"%s\" — file reads \"%s\" — %s", proof.typed, proof.echoed, verdict),
		fmt.Sprintf("visual evidence: screenshot %dB → %dB, display content %s", visual.beforeBytes, visual.afterBytes, changed),
		fmt.Sprintf("wall-clock: %.1fs — physical input events, no API, no DOM", wallSeconds),
	}, "\n")
}
