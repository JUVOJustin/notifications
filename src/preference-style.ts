// Channel count is the only input to the stylesheet. The host can theme every instance independently.
export const preferenceStyle = (channels: number) => `
:host {
  display: block;
  container-type: inline-size;
  color-scheme: light dark;
  --_accent: var(--notification-accent, light-dark(#08685d, #72dcc0));
  --_surface: var(--notification-background, light-dark(#fcfefd, #152320));
  --_text: var(--notification-text, light-dark(#142b28, #eef8f3));
  --_muted: var(--notification-muted, light-dark(#4e6361, #b2c9c4));
  --_rule: var(--notification-divider, light-dark(#d5e0dc, #364944));
  --_group: var(--notification-group, light-dark(#edf4f1, #20332f));
  --_danger: var(--notification-danger, light-dark(#a11e20, #ffa5a1));
  --_off: light-dark(#697f7a, #91a6a1);
}
:host([hidden]) { display: none; }
@supports not (color: light-dark(red, blue)) {
  :host {
    --_accent: var(--notification-accent, #08685d);
    --_surface: var(--notification-background, #fcfefd);
    --_text: var(--notification-text, #142b28);
    --_muted: var(--notification-muted, #4e6361);
    --_rule: var(--notification-divider, #d5e0dc);
    --_group: var(--notification-group, #edf4f1);
    --_danger: var(--notification-danger, #a11e20);
    --_off: #697f7a;
  }
  @media (prefers-color-scheme: dark) {
    :host {
      --_accent: var(--notification-accent, #72dcc0);
      --_surface: var(--notification-background, #152320);
      --_text: var(--notification-text, #eef8f3);
      --_muted: var(--notification-muted, #b2c9c4);
      --_rule: var(--notification-divider, #364944);
      --_group: var(--notification-group, #20332f);
      --_danger: var(--notification-danger, #ffa5a1);
      --_off: #91a6a1;
    }
  }
}
.frame {
  color: var(--_text);
  background: var(--_surface);
  accent-color: var(--_accent);
  text-align: start;
  line-height: 1.45;
  overflow-wrap: anywhere;
  font-size: 1rem;
}
::selection { color: var(--_surface); background: var(--_accent); }
[role="status"], .empty {
  margin: 0;
  color: var(--_muted);
  font-size: .875rem;
  padding: .5rem 0 .75rem;
}
[role="status"]:empty { padding: 0; }
.problem { display:block; font-size:.875rem; margin-block-start:.25rem; }
[role="status"].failed, .problem { color: var(--_danger); font-weight: 600; }
[role="status"].saved { color: var(--_accent); }
.digests {
  margin: 0;
  padding: .25rem .875rem 1rem;
  min-inline-size: 0;
  border: 0;
  border-block-end: 1px solid var(--_rule);
}
.digests legend {
  padding: .625rem 0 0;
  font-weight: 600;
}
.digest-body, .digest-fields, .digest-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: .75rem;
}
.digest-fields {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
}
.digest-field { align-content: start; gap: .375rem; }
.digest-field label {
  justify-content: start;
  min-block-size: 0;
  font-weight: 500;
}
.digest-field select {
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 3rem;
  border: 1px solid var(--_off);
  border-radius: .375rem;
  padding-inline: .625rem;
  font: inherit;
  color: inherit;
  background-color: var(--_surface);
}
.digest-field select:enabled { cursor: pointer; }
.digest-field select[aria-disabled] { cursor: progress; }
.digest-field select:disabled { color: var(--_muted); background-color: var(--_group); }
.digest-body .description { margin: 0; }
@container (min-width: 40rem) {
  .digest-body { grid-template-columns: minmax(0, 1fr) minmax(20rem, 1fr); gap: 1rem; }
  .digest-field { grid-template-columns: minmax(0, 1fr) min(74%, 15rem); gap: .75rem; }
  .digest-field label { justify-content: end; text-align: end; }
  .digest-field .problem { grid-column: 1 / -1; margin: 0; }
  .digest-fields { grid-template-columns: minmax(0, 1fr); }
}
table, tbody { display: block; }
table { width: 100%; border-spacing: 0; border-block-end: 1px solid var(--_rule); }
th, td { padding: 0; vertical-align: middle; }
thead, .missing { display: none; }
th { text-align: start; font-weight: 600; }
.group { display: block; }
.group th {
  display: block;
  padding: .6rem .875rem;
  color: var(--_accent);
  background: var(--_group);
  font-size: .875rem;
}
.topic {
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(35%, 6rem);
  align-items: start;
  padding: 1rem .875rem .5rem;
}
.topic + .topic { border-block-start: 1px solid var(--_rule); }
.description {
  display: block;
  margin-block-start: .2rem;
  font-size: .875rem;
  font-weight: 400;
  color: var(--_muted);
  max-inline-size: 65ch;
}
label {
  display: flex;
  box-sizing: border-box;
  min-block-size: 3rem;
  align-items: center;
  justify-content: center;
  gap: .375rem;
  font-size: .9375rem;
}
label:has(input:enabled):not(:has(input[aria-disabled])) { cursor: pointer; }
[aria-busy="true"] label { cursor: progress; }
.master label {
  display: grid;
  align-content: center;
  justify-content: end;
  justify-items: end;
  padding-block: .25rem;
}
.master input, .track { grid-area: 1 / 1; }
.collapsed .choice { display: none; }
button {
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr);
  align-content: center;
  align-items: baseline;
  text-align: start;
  border: 0;
  background: transparent;
  cursor: pointer;
  font: inherit;
  color: inherit;
  padding: 0;
  inline-size: 100%;
  min-block-size: 3rem;
}
button::before {
  content: "";
  align-self: center;
  inline-size: .45rem;
  block-size: .45rem;
  border-inline-end: 2px solid currentColor;
  border-block-end: 2px solid currentColor;
  transform: rotate(-45deg);
  color: var(--_accent);
}
button:dir(rtl)::before { transform: rotate(45deg); }
button[aria-expanded=true]::before { transform: rotate(45deg); }
button:dir(rtl)[aria-expanded=true]::before { transform: rotate(-45deg); }
button .description { grid-column: 2; }
button .description:empty { display: none; }
.topic:has(button) { padding-block: .625rem; }
button:hover, button:active { color: var(--_accent); }
.choice { grid-column: 1 / -1; }
.choice label { justify-content: space-between; gap: .75rem; }
.choice .caption { flex: 1; }
.hint, .missing { font-size: .8125rem; color: var(--_muted); font-weight: 500; }
.paused .choice label { color: var(--_muted); }
input[type=checkbox] {
  flex: none;
  margin: 0;
  font: inherit;
  inline-size: 1.25rem;
  block-size: 1.25rem;
  cursor: inherit;
}
button:focus-visible, input:focus-visible, select:focus-visible, .master input:focus-visible + .track {
  outline: 3px solid var(--notification-focus, var(--_accent));
  outline-offset: 3px;
}
.hidden, .master .caption {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media not (forced-colors: active) {
  input[type=checkbox][role="switch"] {
    opacity: 0;
    inline-size: 2.5rem;
    block-size: 1.375rem;
  }
  .choice input:disabled {
    appearance: none;
    display: grid;
    place-items: center;
    border-radius: .2rem;
    border: 1px solid var(--_off);
    background: var(--_group);
  }
  .choice input:disabled:checked::before {
    content: "";
    inline-size: .55rem;
    block-size: .275rem;
    border-left: .15rem solid var(--_muted);
    border-bottom: .15rem solid var(--_muted);
    transform: translateY(-.1rem) rotate(-45deg);
  }
  .track {
    display: block;
    box-sizing: border-box;
    pointer-events: none;
    background: var(--_off);
    inline-size: 2.5rem;
    padding: .1875rem;
    border-radius: .75rem;
  }
  .track::before {
    display: block;
    content: "";
    background: var(--_surface);
    inline-size: 1rem;
    block-size: 1rem;
    border-radius: 50%;
  }
  .master input:checked + .track { background: var(--_accent); }
  .master input:checked + .track::before { margin-inline-start: 1.125rem; }
  .master input:disabled + .track { background: var(--_muted); }
  @media (prefers-reduced-motion: no-preference) {
    .track::before { transition: margin-inline-start 160ms cubic-bezier(.15, .8, .25, 1); }
  }
  @media (hover: hover) {
    label:hover input:enabled:not([aria-disabled]) + .track { outline: 2px solid var(--_accent); outline-offset: 2px; }
    .topic:has(input:enabled):hover { background: color-mix(in oklab, var(--_group) 42%, var(--_surface)); }
  }
}
@media (forced-colors: active) {
  :host { --_accent: CanvasText; --_surface: Canvas; --_text: CanvasText; --_muted: CanvasText; --_group: Canvas; --_rule: GrayText; }
  .track { display: none; }
}
@container (min-width: ${22 + channels * 6.5}rem) {
  table.matrix { display: table; table-layout: fixed; }
  .matrix thead {
    position: sticky;
    inset-block-start: var(--notification-sticky-offset, 0);
    z-index: 1;
    display: table-header-group;
    background: var(--_surface);
  }
  .matrix thead th {
    padding: .75rem .375rem;
    color: var(--_muted);
    font-size: .875rem;
    border-block-end: 1px solid var(--_rule);
  }
  .matrix thead th:first-child { width: 39%; padding-inline-start: .875rem; }
  .matrix thead th:not(:first-child) { text-align: center; }
  .matrix tbody { display: table-row-group; }
  .matrix tr { display: table-row; }
  .matrix tr > :is(th,td) { display: table-cell; }
  .matrix .topic > th { padding: 1rem .875rem; }
  .matrix .topic + .topic > * { border-block-start: 1px solid var(--_rule); }
  .matrix .topic td { text-align: center; }
  .matrix label {
    flex-direction: column;
    align-items: center;
    justify-items: center;
    justify-content: center;
    gap: .25rem;
    padding: .625rem .25rem;
  }
  .matrix .hint { order: 1; }
  .matrix label:has(.hint) { padding-block-start: 2.05rem; }
  .matrix input { scroll-margin-block-start: calc(var(--notification-sticky-offset, 0px) + 5rem); }
  .matrix .caption {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
`;
