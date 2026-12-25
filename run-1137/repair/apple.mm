// The list of locales that Hermes gets on Apple, finished by addNamesWithoutScript(): all that Apple's backend calls of bake_intl_locales.h. nameForIcu() is a
// template that nothing uses there, so it is not in the library. Built twice, with the header before and after the repair (-I).
#include "bake_intl_locales.h"
#import <Foundation/Foundation.h>
#include <cstdio>
int main() {
  @autoreleasepool {
    std::vector<std::u16string> all;
    for (NSString *id in [[NSLocale availableLocaleIdentifiers] sortedArrayUsingSelector:@selector(compare:)]) {
      NSString *tag = [id stringByReplacingOccurrencesOfString:@"_" withString:@"-"];
      std::u16string s(tag.length, u'\0');
      [tag getCharacters:reinterpret_cast<unichar *>(&s[0]) range:NSMakeRange(0, tag.length)];
      all.push_back(s);
    }
    size_t listed = all.size();
    bake_intl::addNamesWithoutScript(all);
    for (auto &s : all) std::printf("%s\n", [NSString stringWithCharacters:reinterpret_cast<const unichar *>(s.data()) length:s.size()].UTF8String);
    std::printf("listed %zu, added %zu\n", listed, all.size() - listed);
  }
}
