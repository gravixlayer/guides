// Per-customer warm environments: the Delty pattern. Cold-create vs warm-wake,
// state survival proven. Same guide as typescript/ and python/.
package main

import (
	"fmt"
	"strings"
	"time"
)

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
	pause() error
	resume() error
	kill() error
}

// prepareCustomerEnvironment is the expensive work warmth amortizes.
func prepareCustomerEnvironment(m machine) error {
	if _, err := m.runCmd("mkdir", []string{"-p", "/workspace/customer-app/src"}, 15); err != nil {
		return err
	}
	if err := m.writeFile("/workspace/customer-app/src/app.py", "# customer project — the state warmth preserves\n"); err != nil {
		return err
	}
	if err := m.writeFile("/workspace/customer-app/CHECKOUT-MARKER", fmt.Sprintf("prepared-once-%d", time.Now().UnixNano())); err != nil {
		return err
	}
	install, err := m.runCmd("sh", []string{"-c",
		"for i in $(seq 1 50); do echo dep-$i > /workspace/customer-app/dep-$i.pkg; done && ls /workspace/customer-app/*.pkg | wc -l"}, 60)
	if err != nil {
		return err
	}
	if !install.success || !strings.Contains(install.stdout, "50") {
		return fmt.Errorf("environment preparation failed")
	}
	return nil
}

type warmMeasurement struct {
	prepareMs      int64
	warmWakeMs     int64
	stateSurvived  bool
}

// measureWarmth measures prepare/park/wake with a state-survival probe.
func measureWarmth(m machine) (warmMeasurement, error) {
	prepStart := time.Now()
	if err := prepareCustomerEnvironment(m); err != nil {
		return warmMeasurement{}, err
	}
	prepareMs := time.Since(prepStart).Milliseconds()

	markerBefore, err := m.runCmd("cat", []string{"/workspace/customer-app/CHECKOUT-MARKER"}, 15)
	if err != nil {
		return warmMeasurement{}, err
	}

	if err := m.pause(); err != nil {
		return warmMeasurement{}, fmt.Errorf("pause: %w", err)
	}

	wakeStart := time.Now()
	if err := m.resume(); err != nil {
		return warmMeasurement{}, fmt.Errorf("resume: %w", err)
	}
	probe, err := m.runCmd("cat", []string{"/workspace/customer-app/CHECKOUT-MARKER"}, 30)
	if err != nil {
		return warmMeasurement{}, err
	}
	warmWakeMs := time.Since(wakeStart).Milliseconds()

	survived := probe.success && probe.stdout == markerBefore.stdout && strings.Contains(markerBefore.stdout, "prepared-once")
	return warmMeasurement{prepareMs: prepareMs, warmWakeMs: warmWakeMs, stateSurvived: survived}, nil
}

func renderReport(coldCreateMs int64, m warmMeasurement) string {
	speedup := float64(coldCreateMs) / float64(max(m.warmWakeMs, 1))
	survived := "LOST"
	if m.stateSurvived {
		survived = "SURVIVED"
	}
	return strings.Join([]string{
		fmt.Sprintf("cold create: %dms — prepare: %dms (the work warmth amortizes)", coldCreateMs, m.prepareMs),
		fmt.Sprintf("warm wake: %dms — state %s pause/resume", m.warmWakeMs, survived),
		fmt.Sprintf("the economics: waking warm is %.1fx faster than cold-creating — and preparation is not repeated at all", speedup),
	}, "\n")
}
