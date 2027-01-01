# Vasco over RAMSES II: internal protocol reference

What we know about Vasco heat recovery units: which messages they use, how the app controls them, where they differ from other brands, and what is still open.

- **Updated:** 1 January 2027, branch `vasco-debiet`
- **Tested on:** one T500. Other models are known only from logs and documentation by others.
- **No official documentation:** Vasco does not publish this protocol. Everything here comes from measurements, manuals and other projects.
- **Addresses:** the addresses in the examples come from public logs. Never put addresses of a private installation in this file.

What applies to every brand is in the [shared protocol notes](./protocol.md).

## Contents

1. [How certain is it?](#1-how-certain-is-it)
2. [Overview of features](#2-overview-of-features)
3. [Identifying devices](#3-identifying-devices)
4. [Binding (`1FC9`)](#4-binding-1fc9)
5. [Control](#5-control)
6. [Ventilation demand and sensors](#6-ventilation-demand-and-sensors)
7. [Reading the status](#7-reading-the-status)
8. [Parameters (`2411`)](#8-parameters-2411)
9. [Discovering parameters (`0001`)](#9-discovering-parameters-0001)
10. [Behaviour of the unit](#10-behaviour-of-the-unit)
11. [The Vasco gateway and Modbus](#11-the-vasco-gateway-and-modbus)
12. [Safety rules](#12-safety-rules)
13. [Open questions](#13-open-questions)
14. [Where it is in the code](#14-where-it-is-in-the-code)
15. [Sources](#15-sources)

## 1. How certain is it?

| Label | Meaning |
|---|---|
| **T500** | Seen on the tested T500 |
| **Log** | In a public log of another real Vasco, such as a D60 or D500 |
| **Vasco** | In a manual or data sheet by Vasco |
| **Project** | In the code or documentation of another project |
| **Assumption** | Our own conclusion, not proven yet |

Numbers such as [L2] refer to the [sources](#15-sources). `M` is a measurement on the tested T500, `L` a log, `V` Vasco itself, `P` another project and `F` a forum.

Bytes are counted from 0. Payloads are hexadecimal.

## 2. Overview of features

| Feature | Code | In the app | Certainty |
|---|---|---|---|
| Low, medium, high | `22F1` | yes | T500 |
| Auto | `22F1` | yes | Log (ClimaRad). On the T500 the gateway sent it once, without a visible effect [M8] |
| Away | `22F1` | yes | Log; not tested on the T500 |
| Off | `22F1` | yes | Project; a ClimaRad did not respond to it [L3] |
| High with a timer | `22F3` | yes | Log; not tested on the T500 |
| Low or medium with a timer | `22F3` | **no** | Project |
| Holiday and party mode | `22F1` | yes | T500, sent by the Vasco gateway [M8]. Not sent from Homey yet |
| Fireplace mode | `22F3` | yes | T500, sent by the Vasco gateway [M8]. Not sent from Homey yet |
| Ventilation demand in % | `31E0` | yes | T500, for 100% |
| Reporting CO₂ and humidity | `1298`, `12A0` | yes | CO₂: Log. Not shown that the T500 itself acts on either |
| Reading 27 settings | `2411` | yes | T500 |
| Writing 27 settings | `2411` | yes | The Vasco gateway does this on the T500. Not confirmed from Homey yet |
| Direct bypass control | `22F7` | no card on the Vasco driver | The T500 does not answer the read request |
| Resetting the filter counter | `10D0` | yes | Only known from Orcon |
| Status, temperatures, air flows | `31D9`, `31DA` | yes | T500 |

## 3. Identifying devices

The manufacturer code of Vasco is **`66`** (102) [L5][P3]. Modbus register 40005 of a Vasco unit also reads 102 [P2].

The codes of other brands, and how the app determines the brand, are in the [shared protocol notes](./protocol.md#identifying-devices). Note that the last byte of a `22F1` cannot tell Vasco from ClimaRad. The Vasco device type never depends on that guess.

### `10E0` of a Vasco

Example from a D60 [L5]:

```text
 I --- 32:022222 63:262142 --:------ 10E0 030 000001C83A190F66FFFFFFFFFFFFFFFFFFFF564D442D3137525053303100
```

| Bytes | Value | Meaning | Certainty |
|---|---|---|---|
| 1–4 | `0001C83A` | Product ID; the same as that of a D275 over Modbus [P2] | Log + Project |
| 5–6 | `19 0F` | Software version. Modbus gives 3865 = `0F19` on a D275, so with the bytes swapped [P2]. Another D60 reports `0F 08`, version 15 [L9] | Assumption |
| 7 | `66` | Manufacturer | Log |
| from 18 | `VMD-17RPS01` | Type name in ASCII | Log |

**The type name does not tell which model it is.** The D60 and the D275 both report `VMD-17RPS01` [L5][P2], as does the tested T500. The whole `10E0` of that T500 is the same as the one of the D60 above, byte for byte [M12]. So the app cannot tell the models apart by it.

**Software version 25:** according to Vasco, holiday and party mode only work on units whose circuit board runs software version 25 [V3, p. 12 and 19]. `19` hex is 25, so byte 5 probably tells. That fits the tested T500: both modes work on it [M8], and it reports `19` [M12].

### Other Vasco devices

| Type name | What | Address type in the logs |
|---|---|---|
| `VMN-17LMP01` | Remote | `29:` |
| `VMS-17C01` | CO₂ sensor | `29:` and `37:` |
| `BRDG-02EM23` | Vasco gateway (Airios) | `30:` |
| `VMC-17RP01` | Ventilation unit | `29:` |

Source: [L5]. So the address type is not a reliable way to tell what a device is.

## 4. Binding (`1FC9`)

### Rules

1. **The manufacturer code must match.** Airios devices only bind to devices with the same manufacturer code [P3]. Offers with `67` or `01` got no answer from the T500 [M1]; with `66` it worked [M2]. The address form was the same, and the rejected offers went on for 57 seconds after the unit was up. How long the power was off did differ, so this is strong evidence, but not conclusive.
2. **The unit must have just been powered on.** After plugging it in, it takes about 1 minute and 30 seconds until the fans briefly spin up. After that there are 10 minutes to bind [V1, p. 16].
3. **Leave it unplugged long enough.** Vasco says at least 20 seconds [V4][V5]. We recommend 30.
4. **Limits:** at most 20 switches per unit, and 3 units per switch [V1, p. 17].

### Sequence

A real Vasco remote binding to a D60 [L1]:

```text
 I --- 29:091138 --:------ 29:091138 1FC9 024 0022F17564020022F37564026610E0756402001FC9756402
 W --- 32:022222 29:091138 --:------ 1FC9 012 0031D98056CE0031DA8056CE
 I --- 29:091138 32:022222 --:------ 1FC9 001 00
```

1. **Offer:** blocks of six bytes: index, code and address. It lists `22F1`, `22F3`, `10E0` with index `66`, and `1FC9`.
2. **Accept:** the unit names two codes, `31D9` and `31DA`. So do not assume a single block.
3. **Confirm:** `00`. Make sure it is really sent: if sending fails, the app treats the binding as failed.

**Device info after binding:** according to the notes in [L9], a real Vasco remote then sends its own `10E0`, and the unit asks for it (`RQ 10E0`) when it does not arrive. The notes say this is required for a successful binding. The app does not send a `10E0`; binding to the T500 worked anyway [M2].

The address is encoded as `(type << 18) + number`. So `29:091138` becomes `756402`.

### Two ways of addressing

| Form | Address fields | Seen with |
|---|---|---|
| To itself | `source`, `--:------`, `source` | D60 [L1] and T500 [M2] |
| To everyone | `source`, `63:262142`, `--:------` | D500 [F1] |

The app alternates between the two.

### What the app does

| Setting | Vasco | Other brands |
|---|---|---|
| Offer | `22F1`, `22F3`, `66 10E0`, `1FC9` | `67` instead of `66`; sensors also send a plain sensor offer |
| Addressing | both forms, in turn | only to itself |
| Interval | 5 seconds | 5 seconds |
| Maximum duration | 4 minutes | 90 seconds |
| Target unit | sensor: only a known unit may accept | any, unless one is set |

So with a Vasco, the virtual sensor binds using the offer of a **remote**. This works on the T500 [M2]. We do not know what a real Vasco sensor offers.

**Bind Homey as a remote** uses the same profile, but has not been tested on the T500. The alternative is to use the address of an existing remote that is already bound. That works on the T500.

## 5. Control

Commands are sent as `I` from a **bound** address to the unit. Status requests (`RQ`) may come from the test gateway, which does not need to be bound [M5].

### Setting the mode: `22F1`

Payload `00 SS MM`. SS is the mode, MM seems to be the highest mode number the sender knows:

- `06`: Vasco and ClimaRad remotes [L3], and our app.
- `08`: the Vasco gateway [M8].

The T500 accepts both endings for medium.

| SS | Mode | Certainty |
|---|---|---|
| `00` | off | Project [P1]; no response from a ClimaRad [L3] |
| `01` | away | Log [L3] |
| `02` | low | T500 + Log |
| `03` | medium | T500 + Log |
| `04` | high | T500 + Log |
| `05` | auto | Log of a ClimaRad [L3] + Project [P1]; see below for the T500 |
| `06` | holiday | T500, as `000608` [M8] |
| `07` | party | T500, as `000708` [M8] |
| `08` | fireplace, only seen in `22F3` | T500 [M8] |

The numbering matches Modbus register 41500 up to and including 7 [P2]. Whether the T500 also accepts `06` and `07` with the ending `06` is unknown, so copy the gateway: `08`.

**Auto did nothing visible.** The gateway sent `000508` while the unit was on holiday. The unit kept reporting holiday (`31D9` `000006`), with unchanged fan speeds, until medium was chosen 7 seconds later [M8]. At that time the virtual sensor was asking for 5%. Whether Auto takes longer, or needs something else, is unknown.

The gateway sends a mode once. Real remotes send the same message about five times [L3].

Note that other brands use the same numbers for other modes. On an Orcon, `04` is auto.

### Mode with a timer: `22F3`

Payload `00 02 MM SS 06 00 00`: MM is the number of minutes, SS the mode (`02` low, `03` medium, `04` high) [P1]. The Vasco gateway uses `08` instead of `06` here as well [M8].

| Payload | Meaning | Certainty |
|---|---|---|
| `00021E04060000` | 30 minutes high | Log: real Vasco remote [L4] |
| `00020F02060000` | 15 minutes low | Project [P1] |
| `00023C03060000` | 60 minutes medium | Project [P1] |

- The app only sends high, for 1 to 255 minutes. Values other than 15, 30 and 60 have not been seen in logs.
- When the timer ends, the unit returns to the previous mode. Choosing another mode stops it [V2, p. 5].

### Fireplace mode

Supplies more air than it extracts, so that smoke does not enter the house. According to Vasco, the supply runs at the current mode with a minimum of 60%, and the exhaust at 50% of the supply. It can be set in steps of 5 minutes, up to 90 [V3, p. 19].

- **RF:** a `22F3` with mode `08`, sent three times within about a second by the Vasco gateway [M8]:

  | Payload | Meaning |
  |---|---|
  | `00023208080000` | on for 50 minutes (`32`) |
  | `00020008080000` | off (0 minutes) |

- **It is not a mode but a layer on top of one.** `31D9` keeps reporting the mode, and choosing another mode does not stop it. Only byte 29 of `31DA` shows it: `80` is on, `00` is off.
- **The remaining time is not reported:** bytes 21–22 of `31DA` stayed 0.
- **Measured fan speeds** [M8]: on party, the exhaust went from 86.5 to 50% while the supply stayed at 86.5%. On medium it was 27% exhaust and 58% supply.
- **Modbus (D275):** register 41504, 0–85 minutes, 0 stops it [P2].
- **Wired (T350/T500):** contact X25 on the circuit board [V1, p. 21].

### Bypass

- The T500 does not answer `RQ 22F7` [M5].
- No bypass command was found over Modbus on the D275 [P2].
- The Vasco app has a bypass mode (AUTO/YES/NO) **only for the 225 Compact** [V3, p. 17]. D, T and DX units only have the indoor temperature.
- So it can only be influenced indirectly, with parameter `20`. The range in the Vasco app is 18–30 °C on the D275 [P2].
- On an X425 with the same board, the bypass followed a change of this setting over Modbus within 5 seconds [P5]. It opens when the indoor temperature is above the setting, it is warmer than about 15 °C outside, and the outdoor temperature is at least 3 K below the setting [P6]. Not tested on the T500.

### How the app handles these modes

- **Holiday and party** are modes like the others, but only on the Vasco driver. It has its own list of modes (`ramses_vasco_fan_mode`) and its own flow cards, so other brands do not see them. The app sends them with the ending `08`, as the gateway does, and the other modes with `06`.
- **Fireplace mode** is a reading of its own, not a boost. The app takes it from byte 29 of `31DA`, or from a `22F3` with mode `08`, and sends 0 to 90 minutes, where 0 ends it.
- **Sent once:** the app sends the fireplace command once, while the gateway sends it three times. About 5 seconds after a change it asks for the status, which corrects Homey if the unit did not follow.
- **Bypass card:** not offered on the Vasco driver, because nothing shows that `22F7` works on a Vasco. The general ventilation unit driver still has it.

### Resetting the filter counter

The app sends `W 10D0 00FF`. This comes from an Orcon log and has not been confirmed on a Vasco.

## 6. Ventilation demand and sensors

### `31E0`: demand in percent

Payload for Vasco: **four bytes**, `00 00 VV 00`, with VV in half percent.

| Demand | Payload |
|---|---|
| 0% | `00000000` |
| 50% | `00006400` |
| 100% | `0000C800` |

A real Vasco CO₂ sensor also sends four bytes [L6]. The app sends other brands two groups of four bytes.

### What the T500 does with it [M3]

| Situation | Result |
|---|---|
| Medium, demand 100% | Went to high at once, twice |
| Medium, demand 50% | No change |
| Demand drops afterwards | **Unknown whether it switches back by itself.** In both tests, Homey set it back to medium first |
| Unit on Auto | Not tested. Selecting Auto had no visible effect [M8] |

**So the T500 does not need Auto** to respond to 100%. Vasco itself writes that Auto must be selected when a CO₂ switch controls the unit [V3, p. 19]. Both may be true: Auto may be needed for modulating control, or for switching back.

### Rules of real Vasco sensors

| Rule | Source |
|---|---|
| The unit always follows the **highest** demand of all bound sensors | [V4, p. 2][V5, p. 2] |
| The CO₂ sensor reports every 10 minutes, or at once after a change of 100 ppm | [V4, p. 2] |
| CO₂ target: 950 ppm in Eco, 800 ppm in Comfort | [V4, p. 2] |
| Faulty CO₂ sensor: fixed demand of 40% | [V4, p. 2] |
| A manual mode expires after 12 hours. This is a feature of the **CO₂ switch**, not of the unit | [V4, p. 2] |
| Humidity rises by at least 5% within 2 minutes: Eco 60 minutes medium, Comfort 30 minutes high | [V5, p. 2] |
| Humidity above 70% and colder than 15 °C outside (or outdoor temperature unknown): high | [V5, p. 2] |

The user manual says that outside such a humidity peak the unit stays in the last chosen mode [V2, p. 7]; the newer data sheet says mode 1 [V5]. This may differ between versions.

### Homey's virtual sensor

- **Conversion:** CO₂ from 400 to 1000 ppm and humidity from 60 to 80% each run from 0 to 100%. The highest counts. This is our own curve, not Vasco's.
- **Repeat:** every 5 minutes.
- **Expiry:** a reading or demand counts for one hour. After that, Homey asks for what the remaining fresh readings require, or 0%. This keeps a sensor that dropped out from holding the unit on high. It applies to all brands.
- **Messages:** CO₂ `1298` as `00 PPPP`, humidity `12A0` as `00 HH`, and the demand `31E0`.

## 7. Reading the status

By default, Homey asks for the status every 5 minutes. The unit also reports on its own.

### Right after power-up

The T500 reports itself within seconds after it gets power, but is not up yet [M1][M2]:

- `31D9` is `002000`, without a mode. Byte 18 of `31DA` is `40`, both fans are at 0%, and the supply and extract temperature and both flows are absent (`7FFF`).
- After 48 seconds, twice, it sent `31D9` `000003`: it starts on medium, with both fans at 20%.
- In M2 the offer came 23 seconds after that, and was accepted within 50 ms.

### `31D9`: mode and alerts

Payload `00 FF SS`, for example `000003` for medium. Here SS is the **mode**, numbered as in `22F1`, not a speed [L2][M5]. So `000006` is holiday and `000007` is party [M8].

| Bit in FF | Meaning |
|---|---|
| `80` | fault |
| `20` | dirty filter |
| `10` | frost protection |

The bits come from ramses_rf. They have not been checked separately on a Vasco.

### `31DA`: extended status

Example from the T500 [M5]:

```text
00EF007FFFEFEF067D05F1026A024EA800000232320000EF002AC011CB00
```

| Byte | Value | Meaning | On Vasco |
|---|---|---|---|
| 1 | `EF` | air quality | not present |
| 3–4 | `7FFF` | CO₂ | not present |
| 5, 6 | `EF` | humidity indoors, outdoors | not present |
| 7–8 | `067D` = 16.61 °C | exhaust air to outside | yes |
| 9–10 | `05F1` = 15.21 °C | supply air to the house | yes |
| 11–12 | `026A` = 6.18 °C | extract air from the house | yes |
| 13–14 | `024E` = 5.90 °C | outdoor air | yes |
| 17 | `00` | bypass (`EF` on the D60 = unknown) | the T500 always gives 0 |
| 18 | `02` | mode: 1 low, 2 medium, 3 high, 4 holiday, 5 party [M8], `40` starting up [M1][M2]. The same numbers as Modbus register 41003, **not** those of `22F1` | yes |
| 19 | `32` = 25% | exhaust fan, half percent | yes |
| 20 | `32` = 25% | supply fan, half percent | yes |
| 21–22 | `0000` | remaining timer, minutes | yes |
| 23 | `EF` | post-heater | not present |
| 24 | `00` | pre-heater | yes |
| 25–26 | `2AC0` = 109.44 l/s = 394 m³/h | supply flow, sent in 0.01 l/s | yes |
| 27–28 | `11CB` = 45.55 l/s = 164 m³/h | exhaust flow, sent in 0.01 l/s | yes |
| 29 | `00` | fireplace mode: `80` on, `00` off [M8] | yes |

The order of the temperatures comes from ramses_rf.

### Three kinds of air flow

| Value | Origin | Characteristics |
|---|---|---|
| **Air flow** (calculated) | fan speed × flow set for high | follows a mode change quickly; does not notice a dirty filter |
| **Supply flow** | `31DA`, bytes 25–26 | reported by the unit, slow |
| **Exhaust flow** | `31DA`, bytes 27–28 | reported by the unit, slow |

**Unit of measure: m³/h in the unit, l/s on the air.** Three things to keep apart:

- **In the unit:** m³/h. The Vasco app, the service tool and the settings `0B` and `0C` all use it.
- **In `31DA`:** hundredths of l/s, as RAMSES II prescribes. Example: `1691` = 5777 = 57.77 l/s = 208 m³/h. Every value seen from the T500 is a whole number of m³/h, divided by 3.6 and cut off at two decimals. Read as m³/h directly, this would be 57.77, or 5777.
- **In Homey:** the Vasco driver converts back and shows whole m³/h. The general ventilation unit driver shows l/s.

**Calculated flow,** the same formula as the Vasco app [M6][P2]:

```text
flow = (supply% × parameter 0B + exhaust% × parameter 0C) / 200
```

At 25% and 350 m³/h this gives 87.5 m³/h. Kermid found the same formula on a D275, with three check points [P2].

**The reported flow is unreliable after a mode change:**

- The T500 repeatedly reported `5161` = 750 m³/h, while the model reaches 500 at most [V1, p. 16]. The app ignores everything above 500.
- It takes about 10 to 20 minutes to update.
- The supply flow stayed around 400 m³/h at 25% fan speed. This is unexplained.

### `10D0`: filter

| Unit | Payload | Meaning |
|---|---|---|
| T500 | `00FEFE7ABAFF` | days unknown (`FE`), 61% left [M5] |
| D60 | `00A9B6B90000` | 169 of 182 days, 92.5% left [L7] |

This is a time counter, not a measurement of dirt. The number of days is set with parameter `2B`.

### No answer from the T500

`RQ 22F7` (bypass) and `RQ 12A0` (humidity) went unanswered in the test logs [M5].

### `1F09` of the Vasco gateway

The Vasco gateway sends `1F09` `00067C` every 166 seconds [M5]. `067C` is 1660, so the payload is the interval in tenths of a second. The app does not use it.

## 8. Parameters (`2411`)

### Messages

```text
read       RQ  0000PP
reply      RP  0000PP NN TT VVVVVVVV MMMMMMMM XXXXXXXX SSSSSSSS 64
write      W   0000PP 00 TT VVVVVVVV 00000000 00000000 00000000 00
confirmed  I   same form as the reply, with the new value
```

| Field | Byte | Meaning |
|---|---|---|
| PP | 2 | parameter number |
| NN | 3 | the unit's internal sequence number; `00` when writing |
| TT | 4 | data type |
| V | 5–8 | value |
| M, X | 9–12, 13–16 | minimum, maximum |
| S | 17–20 | step size |
| end | 21 | always `64` on the T500 |

A Vasco reply is 22 bytes long, an Orcon reply 23.

A real change made by the Vasco gateway on the T500, parameter `07` from 35 to 40% [M4]:

```text
RP  00000706000000002300000000000000640000000164
W   00000700000000002800000000000000000000000000
I   00000706000000002800000000000000640000000164
```

The gateway sends the minimum, maximum and step as zeros. This has only been captured for type `00`. That types `10` and `91` are written the same way is an assumption in our code.

### Data types

| Type | Meaning | Pitfall |
|---|---|---|
| `00` | integer, a percentage here | |
| `10` | integer | `FF` is simply 255. On an Orcon it means "not available" |
| `91` | temperature in tenths | Negative values are **16 bits**: `0000FFE2` = −3.0 °C. The minimum does use 32 bits |

### Known parameters

Read from the T500, in order of the internal sequence number. The names come from a comparison with the Vasco app, those of `21` to `23` from the service tool.

| PP | NN | Type | Meaning | Range, step | Modbus D275 [P2] |
|---|---|---|---|---|---|
| `05` | `04` | `10` | **Unknown**, value 400. See below | 0–1000, 5 | possibly 42015 |
| `07` | `06` | `00` | Low: supply, % | 0–100, 1 | 42003 |
| `08` | `07` | `00` | Low: exhaust, % | 0–100, 1 | 42004 |
| `09` | `08` | `00` | Medium: supply, % | 0–100, 1 | 42005 |
| `0A` | `09` | `00` | Medium: exhaust, % | 0–100, 1 | 42006 |
| `51` | `0A` | `00` | Holiday: supply, % | 0–100, 1 | 42016 |
| `52` | `0B` | `00` | Holiday: exhaust, % | 0–100, 1 | 42017 |
| `53` | `0C` | `00` | Party: supply, % | 0–100, 1 | 42018 |
| `54` | `0D` | `00` | Party: exhaust, % | 0–100, 1 | 42019 |
| `0B` | `0E` | `10` | High: supply, m³/h | 0–1000, 1 | 42000 |
| `0C` | `0F` | `10` | High: exhaust, m³/h | 0–1000, 1 | 42007 |
| `20` | `2B` | `91` | Bypass: indoor temperature, °C | −20–50, 0.1 | 42009 |
| `21` | `2C` | `91` | Bypass: outdoor temperature to close, °C. Value 15 [M10] | −20–50, 0.1 | – |
| `22` | `2D` | `91` | Bypass: temperature offset, °C. Value 3 [M10] | −20–50, 0.1 | – |
| `23` | `2E` | `10` | **Bypass: cycle time, seconds.** Value 1800 [M10] | 0–`FFFFFFFF` (no limit), 1 | – |
| `24` | `2F` | `91` | Pre-heater: outdoor temperature, °C | −20–50, 0.1 | 42011 |
| `25` | `30` | `91` | Minimum supply temperature, °C | −20–50, 0.1 | 42013 |
| `2B` | `38` | `10` | Time to change filter, days | 0–1800, 30 | 42014 |
| `3D` | `4A` | `10` | **Unknown**, value 350 | 0–3600, 1 | – |
| `3E` | `4B` | `10` | **Unknown**, value 1800. See below | 0–3600, 1 | – |

The range is what the unit reports, **not what is sensible**. The Vasco app sets tighter limits. On the D275 [P2]: bypass 18–30 °C, pre-heater −5 to −3 °C, minimum supply temperature 7–12 °C.

**Cycle time (`23`).** The unit reports no maximum (`FFFFFFFF`), so the app keeps to a range of its own: 600–7200 seconds [Project]. That is our own cautious choice, not a limit of Vasco. We take `23` to be the bypass cycle time because its place, neighbours and value match the service tool; its effect has not been tested.

All percentages are relative to high mode: supply to `0B`, exhaust to `0C` [P2].

### Flow limits

The lowest and highest fan speed per mode, in percent [M11]. Type `00`, range 0–100, step 1. The Vasco app does not show them.

| Mode | Minimum | Maximum | NN | The tested T500 |
|---|---|---|---|---|
| Low | `0E` | `0F` | `11`, `12` | 12–30% |
| Medium | `10` | `11` | `13`, `14` | 25–60% |
| High | `12` | `13` | `15`, `16` | 50–100% |
| Absence / holiday | `58` | `59` | `17`, `18` | 12–30% |
| Party | `5A` | `5B` | `19`, `1A` | 50–100% |

- **Why these names:** the service tool has exactly ten such settings [F3], and these ten numbers have ten consecutive sequence numbers, in pairs of a low and a high value.
- **Low fits best:** in low mode the exhaust fan stayed at exactly 30.0% and the supply fan went to exactly 12.0%, the two limits. In medium both fans settled at exactly 25.0%, the minimum [M11].
- **Least certain:** which pair is absence and which is party. Their order follows from the values.
- **Assumption:** the unit starts a mode at a fixed speed, then adjusts the fans to the set air flow, and these limits bound that adjustment. In high it settled at 57–59.5%, so there it was not held by a limit.
- The app offers them as settings and refuses a minimum above its maximum [Project]. Settings saved together are all checked before the first is sent. Writing them has not been tried on a unit. A wrong limit can cause noise, too little ventilation or an imbalance.

**Also answered, meaning unknown** [M11]: `0D` = 275 (type `10`, 0–1000, step 25), `14` = 5.0 (type `91`, −20–15), `15` and `16` = 10 (type `00`, 0–25), `55` = 1 (type `00`, 0–1), `56` = 60 and `57` = 50 (type `00`, 1–100), `5C` = 10 (type `00`, 6–240). Do not write these.

### Unknown parameters

**`05`: probably the nominal air flow of the model.** The default setting of a T500 is 400 m³/h [V1, p. 16], exactly the value found. Modbus register 42015 follows the same pattern on other models with this board: 275 on a D275 [P2] and 425 on an X425 [P5]. Only the Vasco gateway asks for `05`.

**`3E`: possibly "Q measurement off time".** A T500 owner saw this service parameter go from 1800 to 600 after a full reset [F2]. The tested T500 has `3E` at 1800, with a range of 0–3600. That rests only on value and range. On 1 January 2027 the reported air flows of the tested T500 changed every 6 to 10 minutes, not every 30, so this setting does not explain that rhythm if it is in seconds. We take `23` to be the bypass cycle time.

**Could "Q measurement off time" be another name for the bypass cycle time (`23`)?** Possible, but not the most likely reading. The log of the service tool does use other names than its settings screen: "Temp open bypass" 22 matches "Indoor temp OPEN" 22, and both names here had the value 1800 [F2][F3]. Against it: the name refers to flow, not to the bypass, and the tested T500 has two separate parameters at 1800, `23` and `3E`.

**`3D`: unknown.** It has the same range, and the sequence number right before `3E`. Possibly a related time.

**Do not write** any of these three. The app stopped asking for `3D` and `3E` when Vasco got its own table.

### Do not confuse with Orcon

The same numbers mean something else. That is why the app compares the data type, and ignores a reply that does not match.

| PP | Orcon | Vasco |
|---|---|---|
| `3D` | Away: supply, % | unknown, 350 |
| `3E` | Away: exhaust, % | unknown, 1800 |
| `52` | Humidity sensor sensitivity | Holiday: exhaust |
| `54` | Humidity sensor overrun | Party: exhaust |

So the parameter table of ramses_rf does not apply to Vasco.

### Hidden service parameters

Vasco's service tool can change up to 99 parameters and read 39 variables through a cable on the circuit board [F2]. The highest sequence number we saw is `5C` = 92, so the list in the unit is longer than the 38 we have read.

One T500 owner published the values that changed in a full reset [F2]. The post gives **no parameter numbers and mostly no units**. The last column is our own comparison:

| Service parameter | After reset | Before | Over RF |
|---|---|---|---|
| Replace time filter | 182 | 59 | `2B` |
| Temp open bypass | 24, set by hand | 22 | `20` |
| Frost protection temp | −3 | 50 | possibly `24`, which is −3 on the tested T500 |
| Defrost supply setpoint | 10 | 59 | possibly `25`, which is 10 on the tested T500 |
| Q measurement off time | 600 | 1800 | possibly `3E` |
| Temp defrost outdoor | 2 | 50 | unknown |
| Temp defrost supply | 12 | 15 | unknown |
| Time defrost | 60 | 59 | unknown |
| Minimum defrost time | 60 | 59 | unknown |
| Defrost blocked time | 120 | 59 | unknown |
| Heater on temp | 2 | 50 | unknown |
| Heater off temp difference | 1 | 5 | unknown |
| Temp emergency stop | −5 | 5 | unknown |
| Auto Fallback Time | 0 | 12 | unknown |
| Flow calibration factors a and b, supply and exhaust | 211–2867 | 211–2867 | unknown |

The same author also mentions, without values [F2]:

- **Fans:** a lower and upper limit per mode, within which the unit may adjust the fan speed.
- **Operation mode:** automatic, constant or manual (service).
- **Bypass:** outdoor temperature to close, temperature offset and cycle time.
- **Passive cooling**, from version 20: function on or off, step time interval, motor step, average supply temperature, minimum outside temperature and comfort temperature. The function is said to be off by default on a T500 and on for a DX5.

### The service tool of a T500

A screenshot of the settings screen [F3] shows these values. They are of the unit in the screenshot, not recommended settings. "RF" is the `2411` number, as far as we know it:

![Settings screen of the Vasco Service Tool](./images/vasco-service-tool-settings.png)

| Group | Setting | Value | RF |
|---|---|---|---|
| Flow | Max flow supply, exhaust | 400, 400 m³/h | `0B`, `0C` |
| Flow | Party supply, exhaust | 75, 75% | `53`, `54` |
| Flow | Medium supply, exhaust | 50, 50% | `09`, `0A` |
| Flow | Low supply, exhaust | 25, 25% | `07`, `08` |
| Flow | Absence supply, exhaust | 20, 20% | `51`, `52` (holiday in the Vasco app) |
| Flow limits | Min and max PWM high | 50, 100% | `12`, `13` |
| Flow limits | Min and max PWM party | 70, 80% | `5A`, `5B` |
| Flow limits | Min and max PWM medium | 25, 75% | `10`, `11` |
| Flow limits | Min and max PWM low | 10, 40% | `0E`, `0F` |
| Flow limits | Min and max PWM absence | 10, 20% | `58`, `59` |
| Operation mode | Automatic Air Flow Control | – | unknown |
| Operation mode | Auto Fallback Time | 12 hours | unknown |
| 1–10 V | Min flow supply, exhaust (1 V) | 60, 60 m³/h | unknown |
| 1–10 V | Max flow supply, exhaust (10 V) | 500, 500 m³/h | unknown |
| Bypass | Indoor temp OPEN | 22 °C | `20` |
| Bypass | Outdoor temp CLOSE | 15 °C | `21` |
| Bypass | Temp OFFSET | 3 °C | `22` |
| Bypass | Cycle Time | 1800 seconds | `23` |
| Bypass | Passive cooling average supply temperature | 16 °C | unknown |
| Filter | Replacement time | 100 days | `2B` |
| Filter | Replacement amount | 15 × 100,000 m³ | unknown |
| Pre-heater | Outdoor temp | 50 °C | `24` |
| Defrost cycle | Supply temp defrost ON | 15 °C | `25`, probably |

**Service parameters can be read over RF.** The Vasco app does not show `21`, `22`, `23` or the [flow limits](#flow-limits), and nothing on the bus had asked for them before. We predicted their numbers and values from this screenshot: between `20` and `24` exactly three numbers were missing, and the tool shows three settings there. The T500 then reported 15, 3 and 1800 [M10]. So the cable and RF reach at least partly the same list. Writing them has not been tried.

The overview screen [F3] shows the fan speeds with their setpoints, the temperatures, the bypass position, and for each air flow the value and its setpoint:

![Overview screen of the Vasco Service Tool](./images/vasco-service-tool-overview.png)

The tool keeps the defaults in text files named `VST Default Version xx` [F2]. Those might link names to numbers. Vasco offers the software through a training for installers [V6], and a wholesaler sells the service set only after that training [V8]. We found no public download.

### Boost units use different numbers

The manual of the 275/350/425/500 Boost publishes an official Modbus list that names a "tag" for each setting [V7, p. 33–34]. Converted to hexadecimal, those tags match the `2411` numbers of an **Orcon**, not those of the tested T500:

| Tag | Hex | Vasco Boost | Same number in our Orcon table |
|---|---|---|---|
| 61, 62 | `3D`, `3E` | Standby: supply, exhaust | Away: supply, exhaust |
| 63, 64 | `3F`, `40` | Mode 1: supply, exhaust | Low: supply, exhaust |
| 65, 66 | `41`, `42` | Mode 2: supply, exhaust | Medium: supply, exhaust |
| 67, 68 | `43`, `44` | Mode 3: supply, exhaust | High: supply, exhaust |
| 117 | `75` | Heating setpoint, room temperature, 0–30 °C | Comfort temperature |
| 132 | `84` | Cooling, room temperature, 1–10 K | not in the table |
| 238 | `EE` | Fireplace duration, 0–60000 seconds | not in the table |

Two conclusions, both **assumptions**:

- Vasco's "tags" are the `2411` numbers. A service parameter list with tags would then give us the RF numbers directly.
- **One parameter table per brand is not enough.** The manual refers to the board `VMD-02RPS54`, while the T500 has a `VMD-17RPS01`. The app gives every Vasco the table of the T500. On a Boost it could show wrong names, for example for `54`, which has the same data type on both. The type name in `10E0` can tell the boards apart.

## 9. Discovering parameters (`0001`)

An Orcon display uses `0001` to ask which parameters a unit has [L8]. **The tested T500 does not answer it:** two requests for slot `00` stayed without a reply, while it answered regular status requests in between [M9]. We did not try other slots.

```text
RQ --- 37:171871 32:155617 --:------ 0001 005 0020000004
RP --- 32:155617 37:171871 --:------ 0001 008 00200000003D0100
```

- Request: `002000`, slot, `04`.
- Reply: `002000`, slot, `00`, **parameter number**, **next slot**, and a last byte.
- Here: slot `00` is parameter `3D`, continue with slot `01`. Parameter number `00` marks the end.

**A slot is not the sequence number NN of `2411`.** In the same Orcon log, parameter `3D` has slot `00` but sequence number `37`, and `31` has slot `09` but sequence number `2E`. So high sequence numbers do not tell how many parameters `0001` shows. It may only show the regular user settings.

So on the T500 this is not a way to find hidden parameters. Predicting numbers from the [service tool](#the-service-tool-of-a-t500) did work.

## 10. Behaviour of the unit

### The fans slow down after about ten minutes

Measured on high, repeating the command every three minutes [M7]:

| Time | Fans (exhaust/supply) | Power | Mode |
|---|---|---|---|
| 0 min | 100 / 100% | about 353 W | high |
| just over 10 min | 60 / 57% | about 103 W | high |

- The mode stays the same. Sending high again does not help, nor does a steady demand of 50% on medium.
- **Likely cause:** the unit keeps the air flow constant [V2, p. 5]. After a measurement, it lowers the fan speed until the flow matches the setting. On medium the target was 45% × 350 = 157.5 m³/h; the exhaust settled at 156 to 162.
- Parameter `3E` or `3D` may play a role in this. That is an assumption.
- So a lower percentage does **not** mean that less air is moved than was asked for.

### Dirty filter

Because the flow is kept constant, a dirty filter makes the fan run faster. If the unit cannot reach the flow, Vasco lists dirty filters as the first cause and blockages as the next [V1, p. 22]. The flow card for imbalance waits half an hour after a mode change, and triggers at most once a day. It does not count while the unit defrosts or is in fireplace mode, as the flows then differ on purpose. If both filters are equally dirty, it sees nothing.

### Frost

- Extracting without supplying from time to time is normal while defrosting [V1, p. 22].
- **If the supply air is colder than 5 °C, the unit stops.** It only starts again after the power has been interrupted [V1, p. 23].
- If the supply air drops below parameter `25`, frost protection starts [V3, p. 13].

### Default percentages

| Mode | Of the maximum that was set |
|---|---|
| Low | 25% |
| Medium | 50% |
| High | 100% |
| Holiday | 10% |
| Party | 75% |

These are the values from the manual [V3, p. 19]; the settings in the unit take precedence.

### 0–10 V

The T500 also has an analogue input (X26): 1 V is 60 m³/h, 10 V is 500 m³/h, linear in between [V1, p. 15]. The app does not use it.

## 11. The Vasco gateway and Modbus

The Vasco gateway is an Airios `BRDG-02EM23` [L5][P2]. It is separate from this app, which only uses RF. Its registers do help to understand RF values.

| Route | Vasco app keeps working | Source |
|---|---|---|
| USB (Modbus) | yes | [P2] |
| Modbus TCP, port 502 | no | [P2][P4] |

- Modbus TCP is off by default. A Siber gateway of the same type needed a factory reset, and binding again without a cloud address [P4].
- This was never tested with the T500. The registers below are from a D275 [P2].

| Register | Function |
|---|---|
| 41003 | current mode: 1 low, 2 medium, 3 high, 4 holiday, 5 party, 24 auto |
| 41004 | remaining timer, minutes |
| 41005, 41006 | exhaust and supply fan, % |
| 41011–41018 | four temperatures |
| 41022 | bypass position, 0 or 100, seen on an X425 [P5] |
| 41500 | requested mode: 2 low, 3 medium, 4 high, 5 auto, 6 holiday, 7 party |
| 41501–41503 | timer low, medium, high, minutes. Only 41501 is confirmed |
| 41504 | fireplace mode, minutes |
| 42000–42019 | settings, see the [parameter table](#known-parameters) |

- **Mind the numbering:** 41003 and 41500 count differently.
- **Secret:** registers 41034–41071 and 41091–41098 hold the cloud address and details of the device. Never log or share them.
- **Registers differ per type:** on the Siber `VMD-02RPS78`, 42000 resets the filter [P3]; on the D275 it is the supply flow of high mode. Never reuse a register from another model.

### Boost units: official Modbus on the unit itself

The 275/350/425/500 Boost has wired Modbus on terminal X510: address 1, 9600 baud, 8 data bits, 1 stop bit, even parity [V7, p. 30]. The registers differ from those of the D275 above. Unlike the T500, these units officially offer [V7, p. 31–34]:

- **Bypass:** register 41550, 0 closed, 100 open, `FF` auto. The status is in 41051.
- **Fireplace mode:** register 41551, 2 no demand, 3 demand.

The manuals of the T350/T500 mention no Modbus. Whether a Boost takes these commands over RF is not tested.

## 12. Safety rules

1. **Reading is fine, writing only on purpose.** Never write a parameter whose meaning is not established.
2. **No blind scanning.** Do not request whole ranges of numbers, and do not try unknown modes.
3. **Leave frost protection, emergency stop and calibration alone.** Wrong values can let the heat exchanger freeze or upset the control. The T500 owner in [F2] would rather have kept the calibration values, looking back.
4. **Read first, then write.** The app refuses to write a Vasco parameter the unit has not reported yet, and enforces the reported range. Only for `23`, where the unit reports no maximum, does the app use its own.
5. **An echo proves nothing.** Only a reply from the unit counts.
6. **Do not use the address of an existing device for a new binding.**
7. **Tests never send RF.** Use only public addresses in them.

## 13. Open questions

| Question | How to answer it |
|---|---|
| Does the T500 switch back when the demand drops to 0%? | Demand 100%, then 0%, without other flows; also once on Auto |
| Does Auto work on the T500, and how does it report it? | Select it and watch `31D9` and `31DA` for longer, with and without demand |
| Does the unit accept holiday, party and fireplace mode from Homey? | Send the payloads of the gateway from a bound address, with permission |
| Does a timer from Homey work on the T500? | Start a short timer and follow `31DA` bytes 21–22 |
| Does writing from Homey work, also for types `10` and `91`? | Change a harmless value by one step and put it back, with permission |
| Which software version does the T500 have? | `RQ 10E0`, and look at bytes 5–6 |
| Are `05`, `3D` and `3E` what we think? | Compare with Vasco's service tool, not by writing |
| Why does the supply flow stay around 400 m³/h? | Measure it independently |
| Can the bypass cycle time (`23`) be written over RF, and what does it do? | One change and back, with permission; in warm weather, compare the cycle before and after |
| Do the flow limits work as we think, and can they be written? | One small change and back, by day and with permission |
| Which numbers do the other service settings have? | Read a few predicted numbers and compare with the screenshot |
| Where is the bypass status? | Compare `31DA` with the Vasco app in warm weather |
| Does Homey bind as a remote? | Test with a new address |

## 14. Where it is in the code

| Part | File |
|---|---|
| Modes, timer, manufacturer code | `lib/ramses/FanScheme.js` (`SCHEMES.vasco`) |
| Binding profile | `lib/ramses/binding.js` (`VASCO_BINDING`, `VASCO_OFFER`) |
| Binding sequence | `lib/domain/BindingSession.js` |
| Parameter table and encoding | `lib/ramses/FanParams.js` (`VASCO_PARAMS`, `decodeParam`, `encodeParam`) |
| Reading the parameters, and again what got lost | `lib/homey/ParamReader.js` |
| Overview of parameters heard | `lib/homey/ParamInventory.js`, settings page of the app |
| Decoding messages | `lib/ramses/decoders.js` |
| Building commands | `lib/ramses/commands.js` |
| Air flows | `lib/homey/VascoFlows.js` |
| Imbalance | `lib/domain/FlowBalance.js` |
| Virtual sensor | `lib/domain/VirtualSensor.js`, `drivers/virtual_sensor/` |
| Device type Vasco heat recovery unit | `drivers/vasco/`, on top of `drivers/fan/` |
| Flow cards only a Vasco has | `drivers/vasco/driver.flow.compose.json`, `lib/homey/flows/VascoFlowCards.js` |
| Tests | `test/binding.test.js`, `test/params.test.js`, `test/domain.test.js`, `test/homey.test.js`, `test/param-reader.test.js`, `test/devices.test.js`, `test/vasco_logs.test.js` with the recordings in `test/fixtures/vasco/` |

## 15. Sources

Links to code are pinned to a commit, so they do not change unnoticed. Everything was consulted on 1 January 2027. Page numbers are those of the PDF. The Vasco documents are in Dutch.

### Measurements (T500)

The messages themselves are in [`test/fixtures/vasco`](../test/fixtures/vasco/README.md), with example addresses and shifted times; the intervals are real. The tests check the code against them. Not everything was kept: M3, M6 and M7 only exist as the results in this document.

| Recording | Belongs to |
|---|---|
| [`binding_rejected.log`](../test/fixtures/vasco/binding_rejected.log) | M1 |
| [`binding.log`](../test/fixtures/vasco/binding.log) | M2 |
| [`parameter_write.log`](../test/fixtures/vasco/parameter_write.log) | M4 |
| [`flows.log`](../test/fixtures/vasco/flows.log), [`unanswered.log`](../test/fixtures/vasco/unanswered.log), [`device_info.log`](../test/fixtures/vasco/device_info.log) | M5, M9, M12 |
| [`modes.log`](../test/fixtures/vasco/modes.log), [`mode_low.log`](../test/fixtures/vasco/mode_low.log) | M8 |
| [`parameters.log`](../test/fixtures/vasco/parameters.log) | M5, M10, M11 |

| No. | What | Date |
|---|---|---|
| M1 | Failed binding: 18 offers with `67` and `01`, no answer. The power was off for only 13 seconds. Offering started while the unit was starting up, and went on for 57 seconds after it was up | 1 Jan 2027 |
| M2 | Successful binding of the virtual sensor with `66`, addressed to itself | 1 Jan 2027 |
| M3 | Tests with a ventilation demand of 100% and 50% | 1 Jan 2027 |
| M4 | Parameter `07` changed by the Vasco gateway, overheard | 30 Dec 2026 |
| M5 | Status and parameter traffic between the T500, the Vasco gateway and the test gateway | 30 Dec 2026 to 1 Jan 2027 |
| M6 | Air flow in Homey compared with the Vasco app | 31 Dec 2026 and 1 Jan 2027 |
| M7 | Fan speed and power on high, with a metering plug | 1 Jan 2027 |
| M8 | Party, fireplace (50 minutes), medium, fireplace off, holiday, auto and medium, chosen in the Vasco app and overheard | 1 Jan 2027 |
| M9 | `RQ 0001` for slot `00`, sent twice from the test gateway, no reply. Mode and fans were not raised | 1 Jan 2027 |
| M10 | Parameters `21`, `22` and `23` read from the test gateway: `0000212C9100000096…`, `0000222D910000001E…`, `0000232E1000000708…` | 1 Jan 2027 |
| M11 | Parameters `0D` to `16` and `55` to `5C` read from the test gateway, next to the fan speeds in the status messages | 1 Jan 2027 |
| M12 | `RQ 10E0` from the test gateway, and the answer | 2 Jan 2027 |

### Public logs

L1 to L8 come from ramses_rf (MIT). Most are also in `test/fixtures/ramses_rf/`, for our tests.

| No. | File | Contents |
|---|---|---|
| L1 | [`code_1fc9.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_1fc9.log) | A Vasco remote binding to a D60 |
| L2 | [`code_31d9.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_31d9.log) | Modes of a D60 |
| L3 | [`code_22f1.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_22f1.log) | Mode commands of Vasco and ClimaRad |
| L4 | [`code_22f3.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_22f3.log) | Timer of the Vasco `VMN-17LMP01` |
| L5 | [`code_10e0.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_10e0.log) | Device info of Vasco devices |
| L6 | [`code_31e0.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_31e0.log) and [`code_1298.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_1298.log) | Demand and CO₂ of a Vasco sensor |
| L7 | [`code_10d0.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_10d0.log) | Filter status of a D60 |
| L8 | [`code_0001_wip.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_0001_wip.log) and [`code_2411_wip.log`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/tests/tests_rf/data_driven/parsers/code_2411_wip.log) | An Orcon display requesting parameters |
| L9 | esphome-ramses: [`rem_fan_vasco.log`](https://github.com/wlcrs/esphome-ramses/blob/af904d82967b5bdc2d939e4b85e76b3b1e14a4eb/tests/fixtures/corpus/bindings/hvac/rem_fan_vasco.log) and [`32_VMD-17RPS01.log`](https://github.com/wlcrs/esphome-ramses/blob/af904d82967b5bdc2d939e4b85e76b3b1e14a4eb/tests/fixtures/corpus/fingerprints/hvac/32_VMD-17RPS01.log) | Binding with notes, and two software versions of a D60 |

### Vasco

| No. | Document |
|---|---|
| V1 | [Installation manual T350/T500](https://vasco.eu/files/downloads/installatiehandleiding-t350-t500/VASCO-INSTALLATIEHANDLEIDING-VENTILATIE-T350-T500-NL.pdf) |
| V2 | [User manual T350/T500](https://vasco.eu/files/downloads/d350-d425-manuel-dinstallation/VASCO-GEBRUIKERSHANDLEIDING-VENTILATIE-T350-T500-NL.pdf) |
| V3 | [Climate Control App manual](https://vasco.eu/files/downloads/handleiding-climate-control-app/90.01.07.41-Handleiding-Climate-Control-App-NL.pdf) |
| V4 | [Data sheet RF CO₂ switch, 04/2026](https://vasco.eu/files/downloads/technische-fiche-co2-rf-schakelaar/90.01.06.80.B-TF-RF-CO2-schakelaar-opbouw_NL-20260402.pdf) |
| V5 | [Data sheet RF RH switch, 04/2026](https://vasco.eu/files/downloads/technische-fiche-rh-rf-schakelaar/90.01.06.84.B-TECHNISCHE-FICHE-RH-RF-BEDIENING-NL-20260402.pdf) |
| V6 | [Tools and services, Service Set software](https://vasco.eu/nl/professional/support/tools-services) |
| V7 | [User and installation manual 275/350/425/500 Boost (H)](https://vasco.eu/files/90.01.16.22_275-350-425-500-Boost-H_Gebruikers-en-installatiehandleiding.pdf) |
| V8 | [Van Oirschot, Service set DII 11VE56001](https://www.vanoirschot.be/nl/product/service-set-dii-enel-na-opleiding-steeds-naam-installateur-vermelden-bij-bestelling/11VE56001) (wholesaler) |

### Other projects

| No. | Project | Used for |
|---|---|---|
| P1 | ramses_rf: [`strategies/vasco.py`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/src/ramses_rf/strategies/vasco.py) and [`models/hvac_schemas.py`](https://github.com/ramses-rf/ramses_rf/blob/2db01eb7fa9e25b8a839907ecdc814cad7b9d51b/src/ramses_rf/models/hvac_schemas.py) | Modes and timers |
| P2 | kermid: [`REGISTERS.md`](https://github.com/kacpergolasz/kermid/blob/4e2adaf7648a8dc58df40c0225cfe1e370419c37/REGISTERS.md) and [`vmd-17rps01.csv`](https://github.com/kacpergolasz/kermid/blob/4e2adaf7648a8dc58df40c0225cfe1e370419c37/kermid/configs/vasco/vmd-17rps01.csv) | Modbus registers of a Kermi/Vasco D275 |
| P3 | pyairios: [manufacturer codes](https://github.com/scabrero/pyairios/blob/cb80416c66df9c36e5f4daf73522e597119ba806/README.md#oem-codes) and [`vmd_02rps78.py`](https://github.com/scabrero/pyairios/blob/cb80416c66df9c36e5f4daf73522e597119ba806/src/pyairios/models/vmd_02rps78.py) | Binding rules, registers of a Siber |
| P4 | siber-vmc-ha: [`BRIDGE_SETUP.md`](https://github.com/baked95/siber-vmc-ha/blob/ef469d5f2bd59a94ff48c1eede06dded95794df0/docs/BRIDGE_SETUP.md) | Accessing the gateway locally |
| P5 | pyairios: [issue 18](https://github.com/scabrero/pyairios/issues/18) and [issue 13](https://github.com/scabrero/pyairios/issues/13) | Registers of a Vasco X425 with a `VMD-17RPS01` |
| P6 | PiotrOrman/Vasco: [`README.md`](https://github.com/PiotrOrman/Vasco/blob/557da538b6119d9a8ea04e5393e6587f4675c7a7/README.md) | Home Assistant integration for the same unit; it still calls it an X350 |

### Forums

| No. | Post | Used for |
|---|---|---|
| F1 | [Home Assistant Community, post 3509 by kihotx, August 2023](https://community.home-assistant.io/t/honeywell-ch-dhw-via-rf-evohome-sundial-hometronics-chronotherm/151584/3509) | Binding of a D500. Taken from our own notes; the site refused an automated check |
| F2 | [Tweakers, GH070, 2 October 2023](https://gathering.tweakers.net/forum/list_messages/2179522) | Service parameters of a T500, before and after a reset |
| F3 | Screenshots of the Vasco Service Tool connected to a T500, from the [same Tweakers topic](https://gathering.tweakers.net/forum/list_messages/2179522); the exact post was not recorded. Copies: [settings](./images/vasco-service-tool-settings.png), [overview](./images/vasco-service-tool-overview.png). The rights stay with their makers | Names, units and values of service settings |

## Updating this document

- Give every new claim a label and a source.
- Update [chapter 2](#2-overview-of-features) and [chapter 13](#13-open-questions) along with it.
- When something is disproven, change the text; do not leave the old claim in place.
