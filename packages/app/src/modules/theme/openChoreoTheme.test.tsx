import {
  openChoreoDarkTheme,
  openChoreoLightTheme,
} from './openChoreoTheme';

describe('OpenChoreo Unified Themes (Phase 3 Gate)', () => {
  it('configures light mode with #FFFFFF sidebar, #5B6ABF flat header, and #F5F6FA canvas', () => {
    const v5 = openChoreoLightTheme.getTheme('v5') as any;
    expect(v5).toBeDefined();
    expect(v5.palette.primary.main.toUpperCase()).toBe('#4F46E5');
    expect(v5.palette.background.default.toUpperCase()).toBe('#F5F6FA');
    expect(v5.palette.navigation.background.toUpperCase()).toBe('#FFFFFF');
    expect(v5.page.backgroundImage).toBe('none');
    expect(v5.page.colors).toEqual(['#5B6ABF', '#5B6ABF']);
  });

  it('provides matching dark mode theme without SVG wave headers', () => {
    const v5 = openChoreoDarkTheme.getTheme('v5') as any;
    expect(v5).toBeDefined();
    expect(v5.palette.mode).toBe('dark');
    expect(v5.page.backgroundImage).toBe('none');
  });
});
