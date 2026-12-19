export interface CachedHierarchy {
  accountsById: Map<
    string,
    { parentId: string | undefined; updatedAt: number; lastCheck?: object }
  >;
  levelMap: Map<number, string[]>;
  maxDepth: number;
}
