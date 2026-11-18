/** Board id (library-relative folder) for a library-relative file path. */
export function folderOf(relPath: string): string {
  const i = relPath.lastIndexOf('/')
  return i < 0 ? '' : relPath.slice(0, i)
}

/** The board a tile sits on: its own board for custom tiles, else its folder. */
export function boardOf(tile: { path: string; boardId?: string }): string {
  return tile.boardId ?? folderOf(tile.path)
}
