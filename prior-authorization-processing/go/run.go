// Executable entrypoint — thin shell over the tested library.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"
)

func runMain() int {
	create, err := realCreate()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	started := time.Now()

	fmt.Println("one desktop machine — the EHR and the payer console…")
	m, err := create()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create machine: %v\n", err)
		return 1
	}
	defer m.kill()

	if err := m.enableDisplay(); err != nil {
		fmt.Fprintf(os.Stderr, "error: enable display: %v\n", err)
		return 1
	}
	time.Sleep(8 * time.Second)

	if _, err := sh(m, "mkdir -p /tmp/pa && rm -f /tmp/pa/referral.json /tmp/pa/authlog.jsonl", 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	seed, err := clinicalSeed()
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/pa/clinical.json", seed); err != nil {
		fmt.Fprintf(os.Stderr, "error: write clinical seed: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/pa/ehr.py", ehrSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write ehr: %v\n", err)
		return 1
	}
	if err := m.writeFile("/tmp/pa/payer.py", payerSource); err != nil {
		fmt.Fprintf(os.Stderr, "error: write payer: %v\n", err)
		return 1
	}
	launch := "cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 ehr.py > ehr.log 2>&1 & " +
		"cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 payer.py > payer.log 2>&1 & sleep 4; " +
		"rm -f /tmp/pa/clinical.json; echo up"
	if _, err := sh(m, launch, 15); err != nil {
		fmt.Fprintf(os.Stderr, "error: launch apps: %v\n", err)
		return 1
	}

	// the proof shape: the referral export must not exist before the pixels invoke it
	before, err := sh(m, "ls /tmp/pa/referral.json 2>&1", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if !strings.Contains(before.stdout, "No such file") {
		fmt.Fprintf(os.Stderr, "error: referral export existed before invocation — proof shape broken\n")
		return 1
	}

	fmt.Println("invoking the EHR referral export — pixel navigation…")
	ehrAnchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/pa/anchors_ehr.json ] && break; sleep 0.5; done; cat /tmp/pa/anchors_ehr.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read ehr anchors: %v\n", err)
		return 1
	}
	ehrAnchors, err := parseAnchors(ehrAnchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.act(exportButtonActions(ehrAnchors["export_button"]), 400, 10000); err != nil {
		fmt.Fprintf(os.Stderr, "error: export click: %v\n", err)
		return 1
	}
	time.Sleep(800 * time.Millisecond)

	referralRaw, err := sh(m, "cat /tmp/pa/referral.json 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read referral: %v\n", err)
		return 1
	}
	referral := strings.TrimSpace(referralRaw.stdout)
	if referral == "" {
		fmt.Fprintf(os.Stderr, "error: menu navigation did not produce the referral export\n")
		return 1
	}
	facts := map[string]string{}
	if err := json.Unmarshal([]byte(referral), &facts); err != nil {
		fmt.Fprintf(os.Stderr, "error: parse referral: %v\n", err)
		return 1
	}
	facts["npi"] = npi
	fmt.Printf("  exported: %s · %s · %s\n", facts["patient_id"], facts["diagnosis_code"], facts["procedure_code"])

	fmt.Println("entering the payer console — one server-side batch, validation is real…")
	payerAnchorsRaw, err := sh(m, "for i in $(seq 1 24); do [ -s /tmp/pa/anchors_payer.json ] && break; sleep 0.5; done; cat /tmp/pa/anchors_payer.json", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read payer anchors: %v\n", err)
		return 1
	}
	payerAnchors, err := parseAnchors(payerAnchorsRaw.stdout)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	if err := m.act(payerEntryActions(payerAnchors, facts), 500, 20000); err != nil {
		fmt.Fprintf(os.Stderr, "error: payer entry: %v\n", err)
		return 1
	}
	time.Sleep(1200 * time.Millisecond)

	logRaw, err := sh(m, "cat /tmp/pa/authlog.jsonl 2>/dev/null", 15)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read authlog: %v\n", err)
		return 1
	}
	logged := ""
	if line := strings.TrimSpace(logRaw.stdout); line != "" {
		var row map[string]any
		if err := json.Unmarshal([]byte(strings.Split(line, "\n")[0]), &row); err == nil {
			logged, _ = row["auth"].(string)
		}
	}
	result := authResult{logged: logged, expected: expectedAuth()}

	exact, detail := verifyAuth(result)
	fmt.Println()
	fmt.Println("prior authorization processing — referral out of the EHR, auth out of the payer")
	fmt.Printf("payer-issued auth: %s\n", orNothing(result.logged))
	fmt.Printf("independently computed: %s\n", result.expected)
	fmt.Printf("correctness: %s\n", detail)
	fmt.Printf("wall-clock: %.1fs\n", time.Since(started).Seconds())
	if !exact {
		return 1
	}
	return 0
}

func main() { os.Exit(runMain()) }
