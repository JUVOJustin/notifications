---
name: Notification profile demo
colors:
  surface: "#fcfefd"
  text: "#142b28"
  muted: "#4e6361"
  accent: "#08685d"
  divider: "#d5e0dc"
  group: "#edf4f1"
  danger: "#a11e20"
  dark-surface: "#152320"
  dark-text: "#eef8f3"
  dark-muted: "#b2c9c4"
  dark-accent: "#72dcc0"
  dark-divider: "#364944"
  dark-group: "#20332f"
  dark-danger: "#ffa5a1"
typography:
  body:
    fontFamily: inherit
    fontSize: 1rem
    lineHeight: 1.45
  supporting:
    fontFamily: inherit
    fontSize: 0.875rem
spacing:
  control: 3rem
  gutter: 0.875rem
  gap: 0.75rem
---

# Notification profile demo

The controls sit inside an existing account page. Inherit the host typography, direction and color scheme. Use the accent for selected controls and saved states, with a text explanation for errors or unavailable choices. Keep keyboard focus distinct in both themes and in forced colors.

Show channel-wide delivery intervals once, above the topic list. Keep the label with each native select. Omit the interval section for fixed schedules and single-topic views. Use grouped rows for scanning, stacked controls in narrow containers and disclosure buttons for the compact list. Reserve enough space for translated labels to wrap.

These visual guidelines apply only to the offline example. Applications supply their own design system when using the [headless preference store](docs/preferences.md).
