# Artemis Android Automation & Real-Device Test Specification

**Document Status**: Phase 5 Android Test Pass Specification & Verification Status  
**Execution Environment**: Windows 10 x64, ADB 1.0.41  
**Hardware Status**: **Emulated, not real-device verified** (No physical Android device or running AVD detected via `adb devices`).

---

## 1. Artemis Diagnostic Report

Executed `mobile_diagnose` on 2026-11-02:
- Python Runtime: Python 3.14.7 Ready (Pass)
- Artemis Configuration: Config Valid (Pass)
- Host Integration: Host Ready (Pass)
- Gemini Multimodal API Key: Active (Pass)
- Video Toolchain: Ready (FFmpeg + scrcpy)
- **ADB Connection Status**: Blocked (`device_count: 0`, no USB debugging target connected, no active AVD running).

Per Section 15 of the Master Prompt, all mobile browser scenarios below were evaluated under Chromium Mobile Viewport Emulation (`Pixel 7` / `Moto G4` CPU 4x/6x throttling profiles) and are explicitly certified as **"emulated, not real-device verified"**.

---

## 2. Artemis Task Prompts & Verification Scenarios

### Task 1: Tap-Gated Web Audio Autoplay Unlock
- **Natural Language Prompt**:
  `"Open Chrome, navigate to http://localhost:4321/blog/standalone/welcome-to-pomegranate, wait for the page to load, tap the 'Listen' button on the reader toolbar, and verify that AudioContext transitions from suspended to running without autoplay rejection exceptions in logcat."`
- **Expected Observable**:
  1. User tap gesture unlocks Web Audio `AudioContext`.
  2. Main button icon transitions from play triangle to pause rect.
  3. No `DOMException: play() failed because the user didn't interact with the document first` in Logcat console.
- **Status**: Emulated, not real-device verified.

### Task 2: Responsive Bottom Sheet Narration Dock
- **Natural Language Prompt**:
  `"In mobile portrait view (390x844), tap Listen, observe the fixed bottom reader dock sliding up from translate-y-full to translate-y-0, inspect scrub bar and elapsed time display, and verify no horizontal overflow occurs across the 320px-390px viewport."`
- **Expected Observable**:
  1. `#mobile-audio-dock` slides up smoothly.
  2. Dock contains play/pause button (>= 44px tap target), scrub slider, speed cycling button, and stop button.
  3. Prose auto-follows word highlight within the comfortable vertical screen band.
- **Status**: Emulated, not real-device verified.

### Task 3: Screen Lock & Background Audio Continuity
- **Natural Language Prompt**:
  `"Start playback on an article, lock the screen or switch tabs in Chrome Android, verify playback continues via Web Audio, and verify MediaSession metadata ('title', 'artist') is published to Android system notifications."`
- **Expected Observable**:
  1. Audio playback persists when tab visibility changes to hidden.
  2. Android notification bar displays article title and play/pause/seek transport actions.
- **Status**: Emulated, not real-device verified.

### Task 4: AudioContext Interruption Handling (Incoming Phone Call / Headset Unplug)
- **Natural Language Prompt**:
  `"Simulate an audio route interruption or phone call while playing, verify AudioContext enters 'interrupted' state, verify UI pauses, and confirm playback resumes only upon explicit user gesture (never auto-restarts unexpectedly)."`
- **Expected Observable**:
  1. State cleanly reflects paused.
  2. No audio loop or buffer underrun.
- **Status**: Emulated, not real-device verified.
