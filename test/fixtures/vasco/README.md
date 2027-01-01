# Recordings of a Vasco T500

Messages between a Vasco T500 heat recovery unit, the Vasco gateway and a `ramses_esp` gateway, overheard on
1 January 2027, a few messages a day or two before or after. Meant for anyone who works with a Vasco over RAMSES II. You
may use them under the license of this repository.

| File | What it shows |
|---|---|
| `binding.log` | Power-up, and a virtual sensor that binds with manufacturer code `66` |
| `binding_rejected.log` | Power-up, and 18 offers with codes `67` and `01` that get no answer |
| `modes.log` | Party, fireplace mode on and off, medium, holiday and auto, from the Vasco app |
| `mode_low.log` | Low, from the Vasco app |
| `flows.log` | How the reported air flows lag behind the fans after a change of mode |
| `parameters.log` | The settings (`2411`) the unit answers, also those with an unknown meaning |
| `parameter_write.log` | How the Vasco gateway writes a setting, and how the unit confirms it |
| `device_info.log` | Filter, device info and sync message |
| `unanswered.log` | Requests that got no answer |

## Format

The format of the packet logs of [ramses_rf](https://github.com/ramses-rf/ramses_rf): time, signal strength (left out,
`...`), message, and our explanation after `#`. An explanation is what we make of the message, not something the unit
says.

`test/vasco_logs.test.js` reads every file, and checks the explanations that matter against the code.

## What was changed

- **Addresses** are replaced, also inside the payload of `1FC9`. The type (the part before the colon) is real.
- **Times** start at 1 January 2000 in every file. The intervals within a file are real, unless the file says otherwise.
- **Left out:** devices of others, and the status requests of our own gateway with, in `flows.log`, the answers in which
  nothing changed.

| Address | Device |
|---|---|
| `32:123456` | T500, reports itself as `VMD-17RPS01` |
| `30:123456` | Vasco gateway, reports itself as `BRDG-02EM23` |
| `18:123456` | `ramses_esp` gateway |
| `37:123456`, `37:111111` | Virtual sensors played by Homey |
| `29:123456` | Remote in whose name Homey sends commands |

## Keep in mind

- This is **one unit in one house**. Settings, fan speeds and flows belong to that installation; they are not defaults.
- The temperatures in `31DA` were not checked, so do not use them to find out which sensor is which.
- Not recorded: auto with a visible effect, an open bypass, a fault, a dirty filter, frost protection, and what a real
  Vasco sensor offers when binding. Recordings of those are welcome.
- Do not write settings with an unknown meaning.

## Adding a recording

1. Leave out devices that are not yours.
2. Replace the addresses, also in `1FC9`: there each six bytes end in the address, as three bytes
   (`type × 262144 + number`).
3. Let the times start at 1 January 2000.
4. Say what you did and what the unit did. What you saw on the unit or in the Vasco app is worth the most.
