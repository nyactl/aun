/** mermaid's settings for diagrams in the colours and the font of the page. */

export interface PageColours {
  readonly foreground: string;
  readonly foregroundMuted: string;
  readonly background: string;
  readonly backgroundInset: string;
  readonly border: string;
}

const properties: Readonly<Record<keyof PageColours, string>> = {
  foreground: '--foreground',
  foregroundMuted: '--foreground-muted',
  background: '--background',
  backgroundInset: '--background-inset',
  border: '--border',
};

/** mermaid's theme engine reads hexadecimal colours only. */
export function hexadecimal(colour: string): string {
  const channels = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(colour);
  if (channels === null) {
    return colour;
  }
  return `#${channels
    .slice(1, 4)
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Reads the colours and the font the page uses in the given theme. An
 * element with that colour scheme resolves them, so the answer does not
 * depend on whether the page has switched already.
 */
function readPage(dark: boolean): { colours: PageColours; fontFamily: string } {
  const probe = document.createElement('span');
  probe.style.colorScheme = dark ? 'dark' : 'light';
  probe.style.display = 'none';
  probe.style.fontFamily = 'var(--font-prose)';
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const colours = Object.fromEntries(
    Object.entries(properties).map(([name, property]) => {
      probe.style.color = `var(${property})`;
      return [name, hexadecimal(style.color)];
    }),
  ) as unknown as PageColours;
  const fontFamily = style.fontFamily;
  probe.remove();
  return { colours, fontFamily };
}

export function themeVariables(
  colours: PageColours,
  fontFamily: string,
  dark: boolean,
): Record<string, unknown> {
  return {
    darkMode: dark,
    fontFamily,
    fontSize: '14px',
    background: colours.background,
    textColor: colours.foreground,
    titleColor: colours.foreground,
    lineColor: colours.foregroundMuted,
    primaryColor: colours.backgroundInset,
    primaryTextColor: colours.foreground,
    primaryBorderColor: colours.foregroundMuted,
    secondaryColor: colours.background,
    secondaryTextColor: colours.foreground,
    secondaryBorderColor: colours.border,
    tertiaryColor: colours.background,
    tertiaryTextColor: colours.foreground,
    tertiaryBorderColor: colours.border,
    mainBkg: colours.backgroundInset,
    nodeBorder: colours.foregroundMuted,
    clusterBkg: colours.background,
    clusterBorder: colours.border,
    edgeLabelBackground: colours.background,
    noteBkgColor: colours.backgroundInset,
    noteTextColor: colours.foreground,
    noteBorderColor: colours.border,
    actorBkg: colours.backgroundInset,
    actorBorder: colours.foregroundMuted,
    actorTextColor: colours.foreground,
    actorLineColor: colours.foregroundMuted,
    signalColor: colours.foregroundMuted,
    signalTextColor: colours.foreground,
    labelBoxBkgColor: colours.backgroundInset,
    labelBoxBorderColor: colours.foregroundMuted,
    labelTextColor: colours.foreground,
    loopTextColor: colours.foreground,
    activationBkgColor: colours.backgroundInset,
    activationBorderColor: colours.foregroundMuted,
  };
}

export function pageTheme(dark: boolean): Record<string, unknown> {
  const { colours, fontFamily } = readPage(dark);
  return { theme: 'base', fontFamily, themeVariables: themeVariables(colours, fontFamily, dark) };
}
