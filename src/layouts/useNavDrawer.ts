import { useCallback, useState } from 'react';
import { useLocation } from 'react-router-dom';

export const NAV_DRAWER_ID = 'app-nav-drawer';
/** The header button that opens the drawer; focus returns to it when the drawer closes. */
export const NAV_MENU_BUTTON_ID = 'app-nav-menu-button';

/**
 * Open state of the navigation drawer, for a layout that renders NavMenuButton and NavDrawer. The drawer is
 * closed by default and closes by itself when the route changes (a link, or browser back/forward).
 */
export function useNavDrawer() {
  const { pathname } = useLocation();
  // The page the drawer was opened on; it only counts as open while that page is showing.
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn !== null && openOn !== pathname) setOpenOn(null);

  const openDrawer = useCallback(() => setOpenOn(pathname), [pathname]);
  const closeDrawer = useCallback(() => setOpenOn(null), []);

  return { open: openOn === pathname, openDrawer, closeDrawer };
}
