/**
 * Fast 2D spatial hash grid for O(1) neighborhood clearance queries.
 */

export class SpatialHash {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.cells = new Map();
  }

  _key(cx, cy) {
    // Supports coordinates up to +/- 32767 cells cleanly
    return ((cx + 32768) << 16) | ((cy + 32768) & 0xffff);
  }

  insert(id, x, y) {
    const cx = Math.floor(x * this.invCellSize);
    const cy = Math.floor(y * this.invCellSize);
    const k = this._key(cx, cy);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push(id);
  }

  /**
   * Invoke callback(id) for all items in cells overlapping the square
   * [x - radius, x + radius] x [y - radius, y + radius].
   * If callback returns true, stops early and returns true.
   */
  query(x, y, radius, callback) {
    const minX = Math.floor((x - radius) * this.invCellSize);
    const maxX = Math.floor((x + radius) * this.invCellSize);
    const minY = Math.floor((y - radius) * this.invCellSize);
    const maxY = Math.floor((y + radius) * this.invCellSize);

    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.cells.get(this._key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          if (callback(bucket[i])) return true;
        }
      }
    }
    return false;
  }
}
