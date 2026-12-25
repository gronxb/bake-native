// Runs the rules of bake_intl_numbers.h for bake_intl_numbers.test.ts, without Hermes. Each line of the input is one
// question, its fields between tabs; each line of the output is its answer.
#include <iostream>
#include <sstream>
#include <vector>

#include "bake_intl_numbers.h"

using namespace bake_intl;

static std::u16string wide(const std::string &s) { return fromUTF8(reinterpret_cast<const uint8_t *>(s.data()), s.size()); }

static std::string utf8(std::u16string_view s) {
  std::string out;
  appendUTF8(out, s.data(), s.size());
  return out;
}

static std::optional<uint8_t> digits(const std::u16string &s) {
  if (s.empty())
    return std::nullopt;
  return uint8_t(std::stoi(utf8(s)));
}

/// The fields after "skeleton": the settings in the order of NumberSettings, the digits as the options give them.
static std::string skeletonOf(const std::vector<std::u16string> &f) {
  NumberSettings o;
  o.style = f[1];
  o.currency = f[2];
  o.currencyDisplay = f[3];
  o.currencySign = f[4];
  o.unit = f[5];
  o.unitDisplay = f[6];
  o.notation = f[7];
  o.compactDisplay = f[8];
  o.signDisplay = f[9];
  auto defaults = defaultFractionDigits(o.style, o.currency, o.notation);
  if (!f[10].empty() || !f[11].empty())
    o.significantDigits = Digits{digits(f[10]).value_or(1), digits(f[11]).value_or(21)};
  else if (!f[12].empty() || !f[13].empty()) {
    o.fractionDigits = fractionDigits(digits(f[12]), digits(f[13]), defaults);
    if (!o.fractionDigits)
      return "RangeError";
  } else if (o.notation != u"compact")
    o.fractionDigits = defaults;
  o.minimumIntegerDigits = digits(f[14]).value_or(1);
  o.useGrouping = f[15] != u"false";
  return utf8(numberSkeleton(o));
}

static std::string hex(const std::string &bytes) {
  std::ostringstream out;
  for (unsigned char c : bytes)
    out << "0123456789abcdef"[c >> 4] << "0123456789abcdef"[c & 15];
  return out.str();
}

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    std::vector<std::u16string> f;
    std::istringstream fields(line + '\t');
    for (std::string field; std::getline(fields, field, '\t');)
      f.push_back(wide(field));
    if (f[0] == u"skeleton") {
      std::cout << skeletonOf(f);
    } else if (f[0] == u"unit") {
      std::cout << (isWellFormedUnitIdentifier(f[1]) ? "yes" : "no") << (mayBeMissing(f[1]) ? " ask" : "");
    } else if (f[0] == u"instead") {
      std::cout << utf8(missingUnitMessage(f[1]));
    } else if (f[0] == u"system") {
      std::cout << (isNumberingSystem(f[1]) ? "yes" : "no");
    } else if (f[0] == u"request") {
      std::cout << hex(numberRequest(f[1], f[2], std::stod(utf8(f[3])), f[4] == u"text").bytes());
    } else if (f[0] == u"answer") {
      Writer answer;
      for (size_t i = 1; i < f.size(); ++i)
        answer.str(f[i]);
      Reader r(reinterpret_cast<const uint8_t *>(answer.bytes().data()), answer.bytes().size());
      std::cout << utf8(textOf(r));
    }
    std::cout << '\n';
  }
}
