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
| `places` | `id`, `floor`, `name`, `aliases`, `kind` (room, area, corridor, lobby, stop, charger, dock, other), and either a `point` or a `polygon`. A name or alias is used once among the places on a floor, as written (after Unicode NFC normalization and trimming). |
| `portals` | `id`, `kind` (door, elevator, stairs), `name`, `floors`, `point`, and `robots`: `"all"`, a list of robot ids, or `[]` for none. |
| `rules` | `id`, `kind`, `places`. `no_go`: robots must not enter. `private`: robots may enter, cameras and recording stay off. Both need places with a polygon. `closed`: robots must not enter during `hours`. |
| `alignments` | `robot`, `floor`, optional `map`, and `transform`: `x`, `y`, `yaw_rad`, `scale`. `scale` is greater than 1e-6 and at most 1e6 building meters per robot map unit. |

**Coordinates.** Meters, in one building frame shared by every floor: x to the right, y up, angles in radians counterclockwise from +x. Points are `[x, y]`; polygons are lists of points, at least 3, not closed by repeating the first point. A polygon must be a simple ring (its outline does not cross or touch itself) enclosing at least 1e-6 square meters (0.000001 m2).

**Alignments.** A point `p` in a robot's own map is at `scale * R(yaw_rad) * p + (x, y)` in the building frame. To send a robot to a place, apply the inverse to the place's point. `toBuilding` and `toRobot` in [src/transform.js](src/transform.js) do both.

**Ids** are lowercase letters, digits, `-`, `_` and `.`, unique across floors, places, portals and rules in one file. Keep them stable: apps and robots store them.

## Prior art

building-map builds on existing work and does not replace it:

- **IMDF** (Indoor Mapping Data Format), published by Apple and now an OGC Community Standard, describes venues, levels, units, openings and amenities for indoor maps people use.
- **IndoorGML**, an OGC standard, models indoor spaces and how they connect, for indoor navigation.
- **Open-RMF's building map**, the `.building.yaml` file from its traffic editor, holds levels, walls, doors, lanes and lifts, and is used to build navigation graphs and simulations for robot fleets.

building-map adds only what robots from different makers need from the building: place names, portals, rules and per-robot alignments. Where one of those formats already covers a part, extend theirs: keep walls, lanes and floor plans in Open-RMF or IMDF, and use building-map for the shared names, rules and alignments on top.

## Validate a file

Needs Node 20.10 or later.

```sh
npm install
npx building-map validate examples/example-tower.json
```

The validator checks the schema, then the references between parts of the file: every place, portal and alignment points at a real floor, every rule points at real places, ids are unique, names and aliases are not blank and not reused (among floors, among portals, and among the places on one floor; names must be unique as written, after Unicode NFC normalization and trimming white space at both ends, where white space includes U+0085 NEXT LINE and U+180E MONGOLIAN VOWEL SEPARATOR, so "Lobby" and "lobby" are two different names), `no_go` and `private` rules cover polygons, every polygon is a simple ring with an area (each corner once, no edge crossing or touching another, corners not all in one line), floors are listed lowest first, and rules with hours have a known building time zone. It warns when a portal lists a robot that has no alignment in the file. Errors and warnings name the JSON Pointer path of the problem. The exit code is 0 when every file is valid and 1 otherwise.

From code:

```js
import { validate } from 'building-map';

const { valid, errors, warnings } = validate(JSON.parse(text));
```

## Develop

```sh
npm install
npm test
```

## Status

v0.1, a draft. Issues and pull requests welcome, above all from people who run Open-RMF or IMDF maps in real buildings. Started by [Cereal Robotics](https://cereal.bot), Apache-2.0.

A converter from Open-RMF `.building.yaml` is planned for a later version.
