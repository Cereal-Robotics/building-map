// Alignment transforms: a point p in a robot's map is at scale * R(yaw_rad) * p + (x, y)
// in the building frame. These two helpers apply the transform and its inverse.

export function toBuilding([px, py], { x, y, yaw_rad, scale }) {
  const c = Math.cos(yaw_rad) * scale;
  const s = Math.sin(yaw_rad) * scale;
  return [c * px - s * py + x, s * px + c * py + y];
}

export function toRobot([bx, by], { x, y, yaw_rad, scale }) {
  const dx = bx - x;
  const dy = by - y;
  const c = Math.cos(yaw_rad) / scale;
  const s = Math.sin(yaw_rad) / scale;
  return [c * dx + s * dy, -s * dx + c * dy];
}
