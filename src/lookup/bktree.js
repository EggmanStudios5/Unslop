/**
 * SWAR 32-bit population count.
 */
export function popcount32(x) {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Computes Hamming distance between two 64-bit BigInt hashes.
 */
export function hammingDistance64(a, b) {
  const xor = a ^ b;
  const lo = Number(xor & 0xffffffffn);
  const hi = Number((xor >> 32n) & 0xffffffffn);
  return popcount32(lo) + popcount32(hi);
}

/**
 * Burkhard-Keller tree for 64-bit perceptual hash lookup within a Hamming
 * distance threshold (default <= 5 bits). Uses iterative traversal.
 */
export class BKTree {
  constructor() {
    this.root = null;
    this.count = 0;
  }

  get size() {
    return this.count;
  }

  insert(hashBigInt) {
    if (this.root === null) {
      this.root = { hash: hashBigInt, children: new Map() };
      this.count = 1;
      return;
    }

    let node = this.root;
    while (true) {
      const dist = hammingDistance64(hashBigInt, node.hash);
      if (dist === 0) {
        return; // Exact duplicate
      }
      const next = node.children.get(dist);
      if (!next) {
        node.children.set(dist, { hash: hashBigInt, children: new Map() });
        this.count++;
        return;
      }
      node = next;
    }
  }

  search(queryBigInt, maxDistance = 5) {
    if (this.root === null) {
      return null;
    }

    let bestHash = null;
    let bestDist = maxDistance + 1;
    const stack = [this.root];

    while (stack.length > 0) {
      const node = stack.pop();
      const dist = hammingDistance64(queryBigInt, node.hash);

      if (dist <= maxDistance && dist < bestDist) {
        bestDist = dist;
        bestHash = node.hash;
        if (dist === 0) {
          break;
        }
      }

      const limit = Math.min(maxDistance, bestDist - 1);
      const minD = dist - limit;
      const maxD = dist + limit;
      for (const [edgeDist, child] of node.children.entries()) {
        if (edgeDist >= minD && edgeDist <= maxD) {
          stack.push(child);
        }
      }
    }

    if (bestHash === null) {
      return null;
    }
    return { hash: bestHash, distance: bestDist };
  }
}

export function buildBKTree(hashesBigUint64Array) {
  const tree = new BKTree();
  if (!hashesBigUint64Array || hashesBigUint64Array.length === 0) {
    return tree;
  }
  for (let i = 0; i < hashesBigUint64Array.length; i++) {
    tree.insert(hashesBigUint64Array[i]);
  }
  return tree;
}
