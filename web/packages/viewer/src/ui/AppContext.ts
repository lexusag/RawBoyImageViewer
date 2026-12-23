import { createContext, useContext, type RefObject } from 'react';
import type { AppModel } from './AppModel.ts';

/** What every component of the screens can ask for. */
export interface AppSurroundings {
  app: AppModel;
  /** Interface size: how many of the page's pixels one of ours is. */
  scale: number;
  /** How many photos the grid has side by side: as far as Up and Down go. */
  columns: RefObject<number>;
}

export const AppContext = createContext<AppSurroundings | null>(null);

export function useApp(): AppSurroundings {
  const surroundings = useContext(AppContext);
  if (!surroundings) throw new Error('Outside BrowserRoot');
  return surroundings;
}

