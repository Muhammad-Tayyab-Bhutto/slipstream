# Slipstream: QA + demo video report (v1, 4 Dec 2026)

## Part A: browser QA

| # | Check | Result |
|---|---|---|
| 1 | Demo tab | PASS |
| 2 | Dashboard | PASS |
| 3 | Issue panel | PASS (the pin doesn't carry to other issues) |
| 4 | Rovo agent | PASS (release-specific question gets a "no filter" disclaimer) |
| 5 | Finish the walkthrough (S4, Rewind) | PASS |
| 6 | Check connection | "Your access works. Teamwork Graph: Using Jira fallback: the last check failed." (TWG **not** connected) |
| 7 | Link made in the UI | PASS (linked 17:19 PKT, alert + dashboard row, removed cleanly) |
| 8 | MCP admin | Switch found ("Expose tools to MCP-compatible apps"), still **Disabled**. Left for you to turn on |

Nothing blocks the demo; all findings are cosmetic or wording issues.

- Full report: `qa/QA_REPORT.md`
- Message for Kiro: **`qa/KIRO_MESSAGE.md`**
- Screenshots: `qa/screenshots/`

## Part B: demo video (v1)

**File:** `video/out/slipstream-demo.mp4`

- Duration: **3:49** (228.7 s)
- Video: 1920×1080, H.264, 30 fps
- Audio: AAC, voice normalised to −16 LUFS per scene, peak −4.7 dB
- Checked with ffprobe; frames extracted to `video/out/frames/` and reviewed.

| Scene | Content | Voice | Scene length |
|---|---|---|---|
| title | Icon, "Slipstream", subtitle, Codegeist 2026 | – | 3.0 s |
| 01 | Hook: the release slipped, nobody told you (Demo tab, sprint 1) | 15.8 s | 16.3 s |
| 02 | Forge app, built-in demo, three teams, nothing at risk (dashboard at 0) | 24.6 s | 25.1 s |
| 03 | **Simulate slip (to S3)** → "moved to sprint 3, 2 alert comments" (the slip lands at about 0:21) | 16.9 s | 17.4 s |
| 04 | Dashboard: Critical / High / 2 × Watch across three teams, then Team view | 30.6 s | 31.1 s |
| 05 | Issue panel: Critical blocker, "Who to talk to (Platform team)", "projected ETA via SLIPPLAT-1" | 22.1 s | 22.6 s |
| 06 | The alert comment on SLIPPAY-1 | 25.5 s | 26.0 s |
| 07 | **Simulate slip (to S4)**: SLIPMOB-2 goes Watch → High | 13.5 s | 14.0 s |
| 08 | Rovo: Slipstream agent → "What is at risk across teams right now?" → "What will a slip in SLIPPLAT-1 hit?" | 28.1 s | 28.6 s |
| 09 | MCP: the admin switch that exposes the three read-only tools | 13.2 s | 13.7 s |
| 10 | How it works (deterministic engine, Rovo explains, Teamwork Graph with Jira fallback, Forge) and Rewind → back to zero | 26.4 s | 26.9 s |
| end | Pitch, "Built on Atlassian Forge · Rovo · Teamwork Graph · MCP", Muhammad Tayyab Bhutto | – | 4.0 s |

### How it was made (and what differs from the brief)

- **Screen capture.** Per your request I didn't open a new browser or log in again; I used your signed-in Chrome tab. Wayland blocks X11 capture. GNOME's screencast records the whole screen, and it kept capturing the editor because you were watching the terminal.
  - So the video is built from **native-resolution captures of each real UI state**, taken live and in order with the real demo controls: S1 → S3 → Rovo → S4 → Rewind.
  - **Remotion** adds the camera zooms, an animated cursor with click ripples, highlight boxes with labels, captions, the title card and the end card.
  - **Effect:** clean cuts between states instead of continuous screen motion. Loading waits (15–25 s per Jira page, about 20 s for Rovo) are cut out.
  - `video/record.mjs` (Playwright `recordVideo`) was **not** used. It needs a separate Playwright browser with its own login.
- **"Load demo data" is not clicked on camera.** Reset deletes and recreates the three projects (about 2 min). Scene 2 shows the demo already loaded and says it loads "with one click".
- **Rovo question.** The brief's "What's at risk for release 4.2?" makes the agent say it has no release filter (QA B3). The video uses the built-in starter "What is at risk across teams right now?" (its answer covers release 4.2), then "What will a slip in SLIPPLAT-1 hit?". Both answers are real.
- **Teamwork Graph** isn't connected on this site. The video never shows it live; the voiceover says "Team context comes from Teamwork Graph, with a Jira fallback", and the panel visibly shows "Team data: Jira fallback".
- **MCP** is mentioned with the real admin switch, which still reads *Disabled*. The voiceover says an admin *can* turn it on. No MCP client call is shown.
- **One mask.** In scene 6, a white box hides an older S4 comment on SLIPPAY-1 left over from the QA run, because Rewind doesn't delete comments (QA B8). Nothing else is altered.
- **Voice.** Generated in the ElevenLabs web app (no API key was available to the shell) with your voice "Muhammad Tayyab Bhutto", Multilingual v2, speed 1.0, stability 50, similarity 75, style 0.
  - Issue keys are spoken as "Slip-Plat one" and "Slip-Pay one"; captions show the real keys.
  - **v1.1:** every scene is now its own short generation in the same voice, because the first v1 took scenes 2–10 from one long take whose voice drifted after about 45 s. All scenes are loudness-normalised to −16 LUFS.
  - `video/voice.mjs` does the same through the API, with hash caching, for the re-record.
- **Music:** none. The optional track is configured in `video/remotion/scenes.json` (`music.file`, −24 dB).

### Known issues to fix before re-recording (mostly app polish, see `qa/KIRO_MESSAGE.md`)

1. Critical and High badges look almost identical (both light red); Watch is light amber. These show in nearly every scene.
2. The baseline dashboard (scenes 2 and 10) shows "No at-risk dependencies yet. Watch some projects…" even though the demo is loaded. An "All clear" state would land the "nothing at risk" beat better.
3. The demo seed assigns everything to "field-demo-bot", so the comment mentions the same bot twice, and Jira Priority "Critical" appears next to a Watch item.
4. Rewind leaves old alert comments behind, which is why scene 6 needs a mask.
5. Video-side: no live motion between states (state cuts only). A true screen recording would need a 10-minute window where Chrome stays in front, or a Playwright profile you log in to once.

### Files

- `video/script.md`: locked script (10 scenes, 437 words)
- `video/vo.json`: voiceover text per scene, with text hashes
- `video/voice/`: scene audio and `cache.json` (git-ignored)
- `video/voice.mjs`: API regeneration with caching
- `video/clips/frames/`: the 18 native keyframes (git-ignored)
- `video/stitch.sh`: tile stitcher
- `video/remotion/`: project, with `scenes.json` (zooms, highlights, cursor and shot timing per scene) and `prepare.mjs` (real durations via ffprobe, captions snapped to the pauses in the audio)
- Render: `cd video/remotion && node prepare.mjs && npm run render`

## What you need to do next

1. **Paste `qa/KIRO_MESSAGE.md` to Kiro**, after un-pausing it.
2. **Watch `video/out/slipstream-demo.mp4` once at normal speed** (3:49). Listen for pronunciation and check that the captions match.
3. **Upload it to YouTube as Public**, yourself. Then put the link in the README "Video" line and in the Devpost submission.
4. Optional: turn on **Expose tools to MCP-compatible apps** in admin (Connected apps → slipstream) if you want MCP enabled for judges. After Kiro's polish, re-run `node prepare.mjs && npm run render` with new keyframes; the voice and timing can be reused unchanged.
