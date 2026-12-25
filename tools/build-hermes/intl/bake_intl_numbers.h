/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The rules of Intl.NumberFormat that need no VM: units, default digits, numbering systems, the ICU number skeleton and
// the message for one number. PlatformIntlBake.cpp reads the options and raises the errors. The ECMA-402 steps are those
// of Hermes' Apple backend. bake_intl_numbers.test.ts compiles this file alone.
#pragma once

#include <algorithm>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "bake_intl_message.h"

namespace bake_intl {

/// The value of \p key in an array of pairs that is sorted by its keys.
template <typename V, size_t N>
std::optional<V> lookup(const std::pair<std::u16string_view, V> (&sorted)[N], std::u16string_view key) {
  auto it = std::lower_bound(std::begin(sorted), std::end(sorted), key, [](const auto &a, std::u16string_view b) { return a.first < b; });
  if (it != std::end(sorted) && it->first == key)
    return it->second;
  return std::nullopt;
}

/// The ICU measure unit (`<type>-<subtype>`, the form every ICU since 62 reads in a number skeleton) of a simple unit
/// that ECMA-402 sanctions; nullopt for every other name.
inline std::optional<std::u16string_view> icuMeasureUnit(std::u16string_view unit) {
  static constexpr std::pair<std::u16string_view, std::u16string_view> units[] = {
      {u"acre", u"area-acre"},
      {u"bit", u"digital-bit"},
      {u"byte", u"digital-byte"},
      {u"celsius", u"temperature-celsius"},
      {u"centimeter", u"length-centimeter"},
      {u"day", u"duration-day"},
      {u"degree", u"angle-degree"},
      {u"fahrenheit", u"temperature-fahrenheit"},
      {u"fluid-ounce", u"volume-fluid-ounce"},
      {u"foot", u"length-foot"},
      {u"gallon", u"volume-gallon"},
      {u"gigabit", u"digital-gigabit"},
      {u"gigabyte", u"digital-gigabyte"},
      {u"gram", u"mass-gram"},
      {u"hectare", u"area-hectare"},
      {u"hour", u"duration-hour"},
      {u"inch", u"length-inch"},
      {u"kilobit", u"digital-kilobit"},
      {u"kilobyte", u"digital-kilobyte"},
      {u"kilogram", u"mass-kilogram"},
      {u"kilometer", u"length-kilometer"},
      {u"liter", u"volume-liter"},
      {u"megabit", u"digital-megabit"},
      {u"megabyte", u"digital-megabyte"},
      {u"meter", u"length-meter"},
      {u"microsecond", u"duration-microsecond"},
      {u"mile", u"length-mile"},
      {u"mile-scandinavian", u"length-mile-scandinavian"},
      {u"milliliter", u"volume-milliliter"},
      {u"millimeter", u"length-millimeter"},
      {u"millisecond", u"duration-millisecond"},
      {u"minute", u"duration-minute"},
      {u"month", u"duration-month"},
      {u"nanosecond", u"duration-nanosecond"},
      {u"ounce", u"mass-ounce"},
      {u"percent", u"concentr-percent"},
      {u"petabyte", u"digital-petabyte"},
      {u"pound", u"mass-pound"},
      {u"second", u"duration-second"},
      {u"stone", u"mass-stone"},
      {u"terabit", u"digital-terabit"},
      {u"terabyte", u"digital-terabyte"},
      {u"week", u"duration-week"},
      {u"yard", u"length-yard"},
      {u"year", u"duration-year"}};
  return lookup(units, unit);
}

/// A unit identifier's part before "-per-" and the part after it, which is empty for a simple unit.
inline std::pair<std::u16string_view, std::u16string_view> unitAndPer(std::u16string_view unit) {
  constexpr std::u16string_view delimiter = u"-per-";
  size_t at = unit.find(delimiter);
  if (at == std::u16string_view::npos)
    return {unit, {}};
  return {unit.substr(0, at), unit.substr(at + delimiter.size())};
}

// https://tc39.es/ecma402/#sec-iswellformedunitidentifier
inline bool isWellFormedUnitIdentifier(std::u16string_view unit) {
  if (icuMeasureUnit(unit))
    return true;
  auto [numerator, denominator] = unitAndPer(unit);
  return icuMeasureUnit(numerator) && icuMeasureUnit(denominator);
}

/// Whether an ICU that a supported system ships does not have this unit. Android 9 has no petabyte, and no percent: the
/// provider can show "5%" there, but not "5 percent per second" or "5 m/%".
inline bool mayBeMissing(std::u16string_view unit) {
  auto [numerator, denominator] = unitAndPer(unit);
  return numerator == u"petabyte" || denominator == u"petabyte" || (!denominator.empty() && numerator == u"percent") ||
      denominator == u"percent";
}

/// The error for a unit that the device does not have, with what works instead when something does.
inline std::u16string missingUnitMessage(std::u16string_view unit) {
  auto [numerator, denominator] = unitAndPer(unit);
  std::u16string message = u"This device cannot show the unit ";
  message.append(unit);
  if (numerator == u"percent")
    message += u"; unitDisplay 'short' works";
  else if (denominator != u"percent")
    message += u"; terabyte works";
  return message;
}

/// The minor units of a currency (ISO 4217).
inline uint8_t currencyDigits(std::u16string_view code) {
  static constexpr std::pair<std::u16string_view, uint8_t> currencies[] = {
      {u"BHD", 3}, {u"BIF", 0}, {u"CLF", 4}, {u"CLP", 0}, {u"DJF", 0},
      {u"GNF", 0}, {u"IQD", 3}, {u"ISK", 0}, {u"JOD", 3}, {u"JPY", 0},
      {u"KMF", 0}, {u"KRW", 0}, {u"KWD", 3}, {u"LYD", 3}, {u"OMR", 3},
      {u"PYG", 0}, {u"RWF", 0}, {u"TND", 3}, {u"UGX", 0}, {u"UYI", 0},
      {u"UYW", 4}, {u"VND", 0}, {u"VUV", 0}, {u"XAF", 0}, {u"XOF", 0},
      {u"XPF", 0}};
  return lookup(currencies, code).value_or(2);
}

struct Digits {
  uint8_t minimum;
  uint8_t maximum;
};

/// The fraction digits when the options name none. A currency's own digits count only in the standard notation:
/// "$1.235E7", not "$1.23E7". https://tc39.es/ecma402/#sec-intl.numberformat
inline Digits defaultFractionDigits(std::u16string_view style, std::u16string_view currency, std::u16string_view notation) {
  if (style == u"currency" && notation == u"standard") {
    uint8_t digits = currencyDigits(currency);
    return {digits, digits};
  }
  return {0, uint8_t(style == u"percent" ? 0 : 3)};
}

/// The fraction digits when the options name at least one of the two; nullopt when the minimum is greater than the
/// maximum. https://tc39.es/ecma402/#sec-setnfdigitoptions
inline std::optional<Digits> fractionDigits(std::optional<uint8_t> minimum, std::optional<uint8_t> maximum, Digits defaults) {
  if (!minimum)
    minimum = std::min(defaults.minimum, maximum.value_or(defaults.minimum));
  if (!maximum)
    maximum = std::max(defaults.maximum, *minimum);
  if (*minimum > *maximum)
    return std::nullopt;
  return Digits{*minimum, *maximum};
}

/// Whether ECMA-402 has this numbering system: one with ten digits, not an algorithm such as "roman" and no alias such as
/// "native". https://tc39.es/ecma402/#table-numbering-system-digits
inline bool isNumberingSystem(std::u16string_view name) {
  static constexpr std::u16string_view names[] = {
      u"adlm",     u"ahom",     u"arab",     u"arabext",  u"bali",     u"beng",     u"bhks",     u"brah",
      u"cakm",     u"cham",     u"deva",     u"diak",     u"fullwide", u"gara",     u"gong",     u"gonm",
      u"gujr",     u"gukh",     u"guru",     u"hanidec",  u"hmng",     u"hmnp",     u"java",     u"kali",
      u"kawi",     u"khmr",     u"knda",     u"krai",     u"lana",     u"lanatham", u"laoo",     u"latn",
      u"lepc",     u"limb",     u"mathbold", u"mathdbl",  u"mathmono", u"mathsanb", u"mathsans", u"mlym",
      u"modi",     u"mong",     u"mroo",     u"mtei",     u"mymr",     u"mymrepka", u"mymrpao",  u"mymrshan",
      u"mymrtlng", u"nagm",     u"newa",     u"nkoo",     u"olck",     u"onao",     u"orya",     u"osma",
      u"outlined", u"rohg",     u"saur",     u"segment",  u"shrd",     u"sind",     u"sinh",     u"sora",
      u"sund",     u"sunu",     u"takr",     u"talu",     u"tamldec",  u"telu",     u"thai",     u"tibt",
      u"tirh",     u"tnsa",     u"tols",     u"vaii",     u"wara",     u"wcho"};
  return std::binary_search(std::begin(names), std::end(names), name);
}

/// The resolved options of one Intl.NumberFormat. A text is empty when the option does not count for the style.
struct NumberSettings {
  std::u16string_view style;
  std::u16string_view currency;
  std::u16string_view currencyDisplay;
  std::u16string_view currencySign;
  std::u16string_view unit;
  std::u16string_view unitDisplay;
  std::u16string_view notation;
  std::u16string_view compactDisplay;
  std::u16string_view signDisplay;
  std::optional<Digits> significantDigits;
  std::optional<Digits> fractionDigits;
  uint8_t minimumIntegerDigits = 1;
  bool useGrouping = true;
};

/// The settings as an ICU number skeleton (the form V8 hands ICU too), so every provider formats with ICU's own number
/// formatter. NumberOptions.kt reads the same tokens below Android 17.
inline std::u16string numberSkeleton(const NumberSettings &o) {
  std::u16string sk;
  auto add = [&](std::u16string_view token) {
    if (!sk.empty())
      sk += u' ';
    sk += token;
  };
  auto addWith = [&](std::u16string_view name, std::u16string_view value) { add(std::u16string(name).append(value)); };
  if (o.style == u"currency") {
    addWith(u"currency/", o.currency);
    if (o.currencyDisplay == u"code")
      add(u"unit-width-iso-code");
    else if (o.currencyDisplay == u"narrowSymbol")
      add(u"unit-width-narrow");
    else if (o.currencyDisplay == u"name")
      add(u"unit-width-full-name");
  } else if (o.style == u"percent") {
    add(u"percent");
    add(u"scale/100");
  } else if (o.style == u"unit") {
    auto [unit, per] = unitAndPer(o.unit);
    if (auto icu = icuMeasureUnit(unit))
      addWith(u"measure-unit/", *icu);
    if (auto icu = icuMeasureUnit(per))
      addWith(u"per-measure-unit/", *icu);
    add(o.unitDisplay == u"narrow" ? u"unit-width-narrow" : o.unitDisplay == u"long" ? u"unit-width-full-name" : u"unit-width-short");
  }
  if (o.notation == u"compact")
    add(o.compactDisplay == u"long" ? u"compact-long" : u"compact-short");
  else if (o.notation == u"scientific" || o.notation == u"engineering")
    add(o.notation);
  if (o.significantDigits) {
    std::u16string p(o.significantDigits->minimum, u'@');
    p.append(o.significantDigits->maximum - o.significantDigits->minimum, u'#');
    add(p);
  } else if (o.fractionDigits) {
    if (o.fractionDigits->maximum == 0) {
      add(u"precision-integer");
    } else {
      std::u16string p(1, u'.');
      p.append(o.fractionDigits->minimum, u'0');
      p.append(o.fractionDigits->maximum - o.fractionDigits->minimum, u'#');
      add(p);
    }
  }
  // ECMA-402 rounds half away from zero ("halfExpand"); ICU's default is half even.
  add(u"rounding-mode-half-up");
  if (o.minimumIntegerDigits > 1)
    addWith(u"integer-width/+", std::u16string(o.minimumIntegerDigits, u'0'));
  if (!o.useGrouping)
    add(u"group-off");
  bool accounting = o.style == u"currency" && o.currencySign == u"accounting";
  if (o.signDisplay == u"never")
    add(u"sign-never");
  else if (o.signDisplay == u"always")
    add(accounting ? u"sign-accounting-always" : u"sign-always");
  else if (o.signDisplay == u"exceptZero")
    add(accounting ? u"sign-accounting-except-zero" : u"sign-except-zero");
  else if (accounting)
    add(u"sign-accounting");
  return sk;
}

/// What a provider gets for one number. The last field is 1 when only the text is needed, so that it can leave out the
/// work of cutting the text into parts; it may give the parts anyway.
inline Writer numberRequest(const std::u16string &locale, const std::u16string &skeleton, double x, bool textOnly) {
  Writer request;
  request.str(locale).str(skeleton).num(x).num(textOnly ? 1 : 0);
  return request;
}

/// The text of an answer of (type, value) parts.
inline std::u16string textOf(Reader &answer) {
  std::u16string text;
  while (!answer.atEnd()) {
    answer.str();
    text += answer.str();
  }
  return text;
}

} // namespace bake_intl
