# building-map

An open format for the map a **building** owns, shared by every robot in it, whoever made the robot.

Each robot navigates on its own map, in its maker's format. That is fine. What goes wrong is everything above navigation: the same lobby has three names in three apps, a no-go area marked in one app is missing in another, and a new robot starts from zero. `building-map` holds the parts that belong to the building:

- **Places, named once:** floors, rooms, stops and chargers, each with one name staff use and optional aliases.
- **Portals:** doors, elevators and stairs, and which robots may use them.
- **Rules:** no-go areas, private rooms where cameras stay off, and closed hours.
- **Alignments:** for each robot, the transform from its own map to the building map, so a place name becomes a point that robot can drive to.

It is not a navigation map, a traffic manager or a robot interface. For those, see Open-RMF, VDA 5050 and ISO 21423. It is meant to sit next to them.

## Example

```json
{
  "format": "building-map/0.1",
  "building": { "id": "example-tower", "name": "Example Tower" },
  "floors": [
    { "id": "f1", "name": "Ground floor", "elevation_m": 0 },
    { "id": "f2", "name": "Floor 2", "elevation_m": 4.2 }
  ],
  "places": [
    { "id": "f2-lobby", "floor": "f2", "name": "Lobby", "aliases": ["2F lobby"], "kind": "lobby",
      "polygon": [[0, 0], [10, 0], [10, 8], [0, 8]] },
    { "id": "f2-server-room", "floor": "f2", "name": "Server room", "kind": "room",
      "polygon": [[26, 10], [30, 10], [30, 15], [26, 15]] },
    { "id": "f2-office-3", "floor": "f2", "name": "Office 3", "kind": "room",
      "polygon": [[20, 10], [25, 10], [25, 15], [20, 15]] }
  ],
  "portals": [
    { "id": "lift-a", "kind": "elevator", "name": "Lift A", "floors": ["f1", "f2"], "point": [15, 10],
      "robots": ["robot-1"] }
  ],
  "rules": [
    { "id": "no-go-server-room", "kind": "no_go", "places": ["f2-server-room"] },
    { "id": "private-office-3", "kind": "private", "places": ["f2-office-3"] }
  ],
  "alignments": [
    { "robot": "robot-1", "floor": "f2", "transform": { "x": 12.4, "y": -3.0, "yaw_rad": 1.5708, "scale": 1 } }
  ]
}
```

Fuller examples are in [examples/](examples/): an office tower, a clinic and a warehouse, all invented.

## The format

The schema is [schema/building-map-0.1.schema.json](schema/building-map-0.1.schema.json) (JSON Schema draft 2020-12). Every field has a description there. In short:

| Field | What it holds |
|---|---|
| `format` | Always `"building-map/0.1"`. |
| `building` | `id`, `name`, and `timezone` (an IANA name, needed when a rule has hours). |
| `floors` | `id`, `name`, `aliases`, `elevation_m`. Listed lowest first. |
| `places` | `id`, `floor`, `name`, `aliases`, `kind` (room, area, corridor, lobby, stop, charger, dock, other), and either a `point` or a `polygon`. A name or alias is used once among the places on a floor. |
| `portals` | `id`, `kind` (door, elevator, stairs), `name`, `floors`, `point`, and `robots`: `"all"`, a list of robot ids, or `[]` for none. |
| `rules` | `id`, `kind`, `places`. `no_go`: robots must not enter. `private`: robots may enter, cameras and recording stay off. Both need places with a polygon. `closed`: robots must not enter during `hours`. |
| `alignments` | `robot`, `floor`, optional `map`, and `transform`: `x`, `y`, `yaw_rad`, `scale`. |

**Coordinates.** Meters, in one building frame shared by every floor: x to the right, y up, angles in radians counterclockwise from +x. Points are `[x, y]`; polygons are lists of points, at least 3, not closed by repeating the first point.

**Alignments.** A point `p` in a robot's own map is at `scale * R(yaw_rad) * p + (x, y)` in the building frame. To send a robot to a place, apply the inverse to the place's point. `toBuilding` and `toRobot` in [src/transform.js](src/transform.js) do both.

**Ids** are lowercase letters, digits, `-`, `_` and `.`, unique across floors, places, portals and rules in one file. Keep them stable: apps and robots store them.

## Prior art

building-map builds on existing work and does not replace it:

- **IMDF** (Indoor Mapping Data Format), published by Apple and now an OGC Community Standard, describes venues, levels, units, openings and amenities for indoor maps people use.
- **IndoorGML**, an OGC standard, models indoor spaces and how they connect, for indoor navigation.
- **Open-RMF's building map**, the `.building.yaml` file from its traffic editor, holds levels, walls, doors, lanes and lifts, and is used to build navigation graphs and simulations for robot fleets.

building-map adds only what robots from different makers need from the building: place names, portals, rules and per-robot alignments. Where one of those formats already covers a part, extend theirs: keep walls, lanes and floor plans in Open-RMF or IMDF, and use building-map for the shared names, rules and alignments on top. The converter below reads Open-RMF files so a site does not draw its map twice.

## Validate a file

Needs Node 20.10 or later.

```sh
npm install
npx building-map validate examples/example-tower.json
```

The validator checks the schema, then the references between parts of the file: every place, portal and alignment points at a real floor, every rule points at real places, ids are unique, names and aliases are not blank and not reused (among floors, among portals, and among the places on one floor; compared ignoring letter case, runs of white space, invisible characters such as zero-width spaces, and different Unicode spellings of the same text, such as fullwidth letters), `no_go` and `private` rules cover polygons, every polygon is a simple ring with an area (each corner once, no edge crossing or touching another, corners not all in one line), floors are listed lowest first, and rules with hours have a known building time zone. It warns when a portal lists a robot that has no alignment in the file. Errors and warnings name the JSON Pointer path of the problem. The exit code is 0 when every file is valid and 1 otherwise.

From code:

```js
import { validate } from 'building-map';

const { valid, errors, warnings } = validate(JSON.parse(text));
```

## Convert from Open-RMF

```sh
npx building-map from-rmf file.building.yaml > out.json
```

It maps levels to floors, named vertices to places (as points; vertices marked `is_charger` become chargers), doors to door portals and lifts to elevator portals. Both `cartesian_meters` files and legacy `reference_image` files are read; for the latter, each level's scale comes from its measurements and y is flipped to point up. Open-RMF does not say which robots may use a door or lift, so converted portals start with `"robots": []` (none) and the converter says so; list the robots that may use each one, then add rules and alignments by hand. A lift becomes a portal only on the levels where `level_doors` lists at least one of its doors, and only if that is two levels or more; a door name the lift does not declare is refused. Ids are made from names only (a place's id is its floor id and its name), never from where something sits in the file, so editing the file does not move an id to another place. Two vertices on one level with one name, two names that would give one id, a name with no Latin letters or digits (ids are lowercase Latin letters and digits, so a name only in another script needs a Latin spelling), and a door with no name are refused; rename them in the traffic editor. The result is validated before it is printed.

Limits in v0.1: levels must already share one frame. Fiducial alignment is not applied, and a file where any two observations of one fiducial, on any levels, are more than 0.25 m apart is refused rather than converted wrong; lift positions are read on the lift's `reference_floor_name`, else on the file's `reference_level_name`, else on the first level in the file, and a reference that names no level is refused; `web_mercator` files are not supported; and the YAML reader handles what the traffic editor writes (block and flow maps and lists, at the root or on their own line, quoted strings with YAML escapes such as `\xE9` and `\U0001F600`, comments) but not anchors, tags or multi-line strings.

## Develop

```sh
npm install
npm test
```

## Status

v0.1, a draft. Issues and pull requests welcome, above all from people who run Open-RMF or IMDF maps in real buildings. Started by [Cereal Robotics](https://cereal.bot), Apache-2.0.
