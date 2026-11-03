# Artemis Mobile Testing Tasks: FlexCarousel Theme Switcher

> Prepared per `PROMPT_THEME_SWITCHER_FLEX_CAROUSEL.md` §16 for Google Artemis Android UI automation.
>
> **Device Environment Status**:
> As verified in Phase 0 via `mobile_diagnose`: Android SDK `build-tools` and emulator `Pixel_8_API_34` are present on the host. However, ADB daemon reported: `[REQUIRED] Device / Emulator Connected: ADB is ready, but no active Android device or emulator was detected`.
> Consequently, Artemis automation steps are documented here for automated mobile test execution, with status recorded as **"emulated / test-suite verified, not real-device verified"** in accordance with §16 / §20.10.

---

## Artemis Natural Language Tasks

### Task 1: Open Theme Switcher Modal and Verify Initial Theme
```text
Navigate to http://localhost:4321/.
Wait for page to render with Pomegranate theme in TUI mode.
Tap the palette button #theme-toggle-btn in the top right navbar.
Verify the theme switcher modal opens with the title "THEME SELECTOR".
Confirm the modal bottom sheet is rendered with safe area padding.
Verify the WebGL carousel is centered on the active Pomegranate card (card 01 of 07).
Capture screenshot: artemis-01-open-pomegranate.png.
```

### Task 2: Drag/Swipe Through All 7 Cards
```text
Perform horizontal touch drag gestures from right to left across the carousel track.
Swipe through all 7 cards: Pomegranate -> Catppuccin -> Gruvbox -> Solarized -> Tokyo Night -> Nord -> Dracula.
Verify the active card title updates with smooth spring physics and momentum scrolling.
Confirm that merely dragging through cards DOES NOT change the underlying site theme.
Capture screenshot: artemis-02-drag-dracula.png.
```

### Task 3: Switch Light/Dark Variant Live
```text
While focused on Catppuccin, tap the "Mode" toggle switch.
Verify preview image updates smoothly to Catppuccin Latte (light mode preview).
Tap the "Apply Catppuccin" button.
Verify the theme transition executes, modal closes, and the site updates to Catppuccin light mode.
Verify that navbar, background, and fonts update to Catppuccin Standard mode.
Capture screenshot: artemis-03-apply-catppuccin-light.png.
```

### Task 4: Accessible List View and Back-Button Dismissal
```text
Tap the palette button #theme-toggle-btn to reopen the modal.
Tap the "[LIST VIEW]" toggle button.
Verify the accessible vertical radio list of all 7 themes appears with preview thumbnails.
Tap "Pomegranate" radio option.
Tap "[ APPLY POMEGRANATE ]".
Verify Pomegranate TUI mode is restored.
Tap #theme-toggle-btn to reopen modal.
Press Android hardware/gesture Back button.
Verify modal dismisses cleanly and focus returns to navbar trigger.
Capture screenshot: artemis-04-back-button-dismiss.png.
```

### Task 5: Screen Rotation & Responsive Sheet Verification
```text
Tap #theme-toggle-btn to open modal in portrait (390x844).
Rotate device to landscape orientation (844x390).
Verify the modal layout adapts to full-height compact row layout without horizontal overflow.
Verify Apply button remains accessible and touch targets are >= 44px.
Capture screenshot: artemis-05-landscape-sheet.png.
```
