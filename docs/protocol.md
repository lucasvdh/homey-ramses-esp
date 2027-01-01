# RAMSES II ventilation: shared protocol notes

Internal notes on what applies to **every** brand. What is specific to one brand belongs in its own file:

- [Vasco](./vasco.md)

The [protocol page of the website](../website/content/docs/en/protocol.mdx) explains frames, message codes and modes per brand to users. Do not repeat that here.

Bytes are counted from 0. Payloads are hexadecimal.

## Identifying devices

### Device info: `10E0`

| Bytes | Meaning |
|---|---|
| 1–4 | Product ID |
| 5–6 | Software version, probably with the bytes swapped. An assumption, [based on Vasco](./vasco.md#3-identifying-devices) |
| 7 | Manufacturer |
| from 18 | Type name in ASCII, up to the first `00` |

Example, a Vasco D60 [1]:

```text
 I --- 32:022222 63:262142 --:------ 10E0 030 000001C83A190F66FFFFFFFFFFFFFFFFFFFF564D442D3137525053303100
```

### Manufacturer codes

| Code | Brand | Scheme in the app | Source |
|---|---|---|---|
| `01` | Itho | yes | [1] |
| `65` | ClimaRad | yes | [1] |
| `66` | Vasco | yes | [1][2] |
| `67` | Orcon | yes | [1][2] |
| `6A` | Siber, Brofer, Hopper | no | [1][2] |
| `6C` | Nuaire | yes | [1] |

One code can cover several brands, as `6A` shows. The same code is used when binding: Airios devices only bind to devices with the same manufacturer code [2].

### How the app determines the brand

1. The brand the user chose, or the device type: a **Vasco heat recovery unit** is always Vasco.
2. The manufacturer in the unit's `10E0`.
3. The last byte of a `22F1`. `06` means Vasco or ClimaRad, `0A` Nuaire. Orcon and Itho both use `04`, so that says nothing.

With only an `06`, the app uses a scheme of its own, "Vasco / ClimaRad" (`VASCO_OR_CLIMARAD`). It holds what both have in common: no holiday, party or fireplace mode, and not the parameter table of Vasco. The unit's own `10E0`, or a choice by the user, replaces it.

Code: `schemeByOem`, `schemeBySuffix` and `learntScheme` in `lib/ramses/FanScheme.js`.

### Address types

The first two digits of an address are not a reliable way to tell what a device is. For example, Vasco CO₂ sensors appear as both `29:` and `37:` [1].

## Sources

Links are pinned to a commit. Consulted on 1 January 2027.

1. ramses_rf, [`code_10e0.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_10e0.log): device info of many brands. Also in `test/fixtures/ramses_rf/`.
2. pyairios, [manufacturer codes](https://github.com/scabrero/pyairios/blob/cb80416c66df9c36e5f4daf73522e597119ba806/README.md#oem-codes).
