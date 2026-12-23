import type { ThemeConfig } from 'antd'

/** The look shared by every product in the suite. The reference design sets these values (D16), theme.css repeats them for
    plain elements, and tests/theme.test.ts fails when either one drifts from the reference. */
export const tokens = {
  nav: '#11223b', 'nav-muted': '#a7b6cd', ink: '#1b2d47', muted: '#68778b', line: '#e1e7ef', 'panel-line': '#9aa9be',
  soft: '#f4f7fb', white: '#fff', blue: '#2c60ce', 'blue-soft': '#edf3ff', teal: '#008f83', 'teal-soft': '#e8f6f2',
  amber: '#ad7018', 'amber-soft': '#fff5df', red: '#bd3e4e', 'red-soft': '#fff0f1',
  radius: '10px', shadow: '0 16px 48px #11223b1c', mono: '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
} as const
export const font = 'Inter, "Segoe UI", Arial, sans-serif'

export const theme: ThemeConfig = {
  token: {
    colorPrimary: tokens.blue, colorPrimaryHover: '#2452b6', colorPrimaryActive: '#2452b6', colorError: tokens.red,
    colorLink: tokens.blue, colorLinkHover: '#2452b6', colorText: tokens.ink, colorBorder: '#d5deea',
    fontFamily: font, fontSize: 14, borderRadius: 6, borderRadiusSM: 6, controlHeight: 33, controlHeightSM: 33, motionDurationMid: '0.15s',
  },
  components: {
    Button: {
      fontWeight: 550, paddingInline: 9, paddingInlineSM: 9, defaultShadow: 'none', dangerShadow: 'none', primaryShadow: '0 2px 2px #204e9a14',
      defaultHoverBg: '#f3f6fa', defaultHoverBorderColor: '#b8c7da', defaultHoverColor: tokens.ink,
      defaultActiveBg: '#f3f6fa', defaultActiveBorderColor: '#b8c7da', defaultActiveColor: tokens.ink,
      textTextColor: '#5c6d83', textTextHoverColor: tokens.ink, textHoverBg: '#f3f6fa',
    },
  },
}
