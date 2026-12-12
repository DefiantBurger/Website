import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import Nav from '../../src/lib/components/Nav.svelte';
import { router } from '../../src/lib/router.svelte';
import { theme } from '../../src/lib/theme.svelte';

beforeEach(() => {
  router.path = '/';
});

describe('Nav on desktop', () => {
  beforeEach(async () => {
    await page.viewport(1280, 800);
  });

  test('marks the current page, and its section on subpages', async () => {
    const screen = await render(Nav);
    const projects = screen.getByRole('link', { name: 'Projects' });
    const home = screen.getByRole('link', { name: 'Home' });

    await expect.element(home).toHaveAttribute('aria-current', 'page');
    await expect.element(projects).not.toHaveAttribute('aria-current');

    router.path = '/projects';
    await expect.element(projects).toHaveAttribute('aria-current', 'page');
    await expect.element(home).not.toHaveAttribute('aria-current');

    router.path = '/projects/some-project';
    await expect.element(projects).toHaveAttribute('aria-current', 'true');
  });

  test('keeps anchor targets below the sticky bar', async () => {
    const screen = await render(Nav);
    const height = screen.getByRole('navigation', { name: 'Main' }).element() as HTMLElement;

    await expect
      .poll(() => document.documentElement.style.scrollPaddingTop)
      .toBe(`${height.offsetHeight}px`);
    expect(height.offsetHeight).toBeGreaterThan(0);
  });

  test('toggles the theme', async () => {
    const before = theme.current;
    const screen = await render(Nav);
    const button = screen.getByRole('button', {
      name: before === 'dark' ? 'Light Mode' : 'Dark Mode',
    });

    await button.click();

    expect(theme.current).not.toBe(before);
    expect(document.documentElement.dataset.theme).toBe(theme.current);
    theme.set(before);
  });
});

// Not exact: Vitest's in-page locator doesn't parse the CSS alt text (`'[' / ''`) that
// brackets the label, and counts the raw content as part of the name.
const MENU_BUTTON = { name: /menu/ };

describe('Nav menu on phones', () => {
  beforeEach(async () => {
    await page.viewport(400, 800);
  });

  afterEach(() => {
    router.path = '/';
  });

  async function openMenu() {
    const screen = await render(Nav);
    const menuButton = screen.getByRole('button', MENU_BUTTON);
    await menuButton.click();
    await expect.element(menuButton).toHaveAttribute('aria-expanded', 'true');
    return { screen, menuButton };
  }

  test('hides the links until opened', async () => {
    const screen = await render(Nav);

    await expect.element(screen.getByRole('link', { name: 'Projects' })).not.toBeInTheDocument();
    await screen.getByRole('button', MENU_BUTTON).click();
    await expect.element(screen.getByRole('link', { name: 'Projects' })).toBeVisible();
  });

  test('closes on Escape and hands focus back to the menu button', async () => {
    const { screen, menuButton } = await openMenu();
    // The menu follows its button in the DOM, so Tab lands on its first link (/Home/: the
    // current page's CSS prompt prefix trips the locator the same way).
    await userEvent.tab();
    await expect.element(screen.getByRole('link', { name: /Home/ })).toHaveFocus();

    await userEvent.keyboard('{Escape}');

    await expect.element(menuButton).toHaveAttribute('aria-expanded', 'false');
    await expect.element(menuButton).toHaveFocus();
  });

  test('closes on a click outside it, but not inside it', async () => {
    const { screen, menuButton } = await openMenu();

    // Dispatched rather than clicked: a real click mid-list would follow a link.
    screen
      .getByRole('list')
      .element()
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.element(menuButton).toHaveAttribute('aria-expanded', 'true');

    document.body.click();
    await expect.element(menuButton).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes when the page changes some other way (Back, the shell)', async () => {
    const { menuButton } = await openMenu();

    router.path = '/about';

    await expect.element(menuButton).toHaveAttribute('aria-expanded', 'false');
  });
});
