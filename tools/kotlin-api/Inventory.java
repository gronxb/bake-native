import com.intellij.openapi.util.Disposer;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiErrorElement;
import com.intellij.psi.util.PsiTreeUtil;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.jetbrains.kotlin.cli.jvm.compiler.EnvironmentConfigFiles;
import org.jetbrains.kotlin.cli.jvm.compiler.KotlinCoreEnvironment;
import org.jetbrains.kotlin.config.CompilerConfiguration;
import org.jetbrains.kotlin.lexer.KtTokens;
import org.jetbrains.kotlin.psi.*;

class Inventory {
    private static final Set<String> TIERS = Set.of(
        "BakeNativeTestingApi", "BakeNativeGeneratedApi", "BakeNativeHostApi", "BakeNativeControlsApi", "BakeNativeWireApi"
    );
    // The built-in spec is emitted by the same generator that emits apps' own public spec types.
    private static final Set<String> GENERATED = Set.of(
        "com.bakenative.generated.PlatformInfo", "com.bakenative.generated.PlatformSpec"
    );

    private static boolean visible(KtModifierListOwner declaration) {
        return !declaration.hasModifier(KtTokens.PRIVATE_KEYWORD)
            && !declaration.hasModifier(KtTokens.INTERNAL_KEYWORD)
            && declaration.getAnnotationEntries().stream().noneMatch(annotation ->
                annotation.getShortName() != null && TIERS.contains(annotation.getShortName().asString())
            );
    }

    private static String text(PsiElement element) {
        return element == null ? "" : element.getText().replaceAll("\\s+", " ");
    }

    private static String type(KtTypeReference reference) {
        return reference == null ? "<inferred>" : text(reference);
    }

    private static String parameters(List<KtParameter> values) {
        return values.stream().map(p -> (p.isVarArg() ? "vararg " : "") + p.getName() + ": "
            + type(p.getTypeReference()) + (p.hasDefaultValue() ? " = default" : ""))
            .collect(Collectors.joining(", ", "(", ")"));
    }

    private static String modifiers(KtModifierListOwner declaration) {
        var result = new ArrayList<String>();
        for (var token : List.of(KtTokens.PROTECTED_KEYWORD, KtTokens.FINAL_KEYWORD,
                KtTokens.OPEN_KEYWORD, KtTokens.ABSTRACT_KEYWORD, KtTokens.SEALED_KEYWORD,
                KtTokens.OVERRIDE_KEYWORD, KtTokens.CONST_KEYWORD, KtTokens.INLINE_KEYWORD,
                KtTokens.SUSPEND_KEYWORD, KtTokens.OPERATOR_KEYWORD)) {
            if (declaration.hasModifier(token)) result.add(token.getValue());
        }
        return result.isEmpty() ? "" : String.join(" ", result) + " ";
    }

    private static String receiver(KtTypeReference reference) {
        return reference == null ? "" : " on " + text(reference);
    }

    private static void collect(Set<String> lines, KtDeclaration declaration, String owner) {
        if (!visible(declaration)) return;
        String prefix = modifiers(declaration);
        if (declaration instanceof KtConstructor<?> constructor) {
            lines.add(prefix + "constructor " + owner + parameters(constructor.getValueParameters()));
            return;
        }
        if (!(declaration instanceof KtNamedDeclaration named) || named.getName() == null) return;
        String path = owner + "." + named.getName();
        if (TIERS.contains(named.getName()) || GENERATED.contains(path)) return;

        if (declaration instanceof KtEnumEntry) {
            lines.add("case " + path);
        } else if (declaration instanceof KtClassOrObject cls) {
            var supers = cls.getSuperTypeListEntries().stream()
                .map(entry -> text(entry.getTypeReference())).collect(Collectors.joining(", "));
            String kind = cls instanceof KtClass k
                ? k.isInterface() ? (k.getFunKeyword() == null ? "interface" : "fun interface")
                    : k.isEnum() ? "enum class" : k.isAnnotation() ? "annotation class"
                    : k.isData() ? "data class" : "class"
                : "object";
            lines.add(prefix + kind + " " + path + text(cls.getTypeParameterList())
                + (supers.isEmpty() ? "" : " : " + supers));
            if (cls instanceof KtClass k && !k.isInterface() && !k.isEnum() && !k.isSealed()) {
                var primary = cls.getPrimaryConstructor();
                if (primary != null) collect(lines, primary, path);
                else if (cls.getSecondaryConstructors().isEmpty()) lines.add("constructor " + path + "()");
            }
            for (var parameter : cls.getPrimaryConstructorParameters()) {
                if (parameter.hasValOrVar() && visible(parameter)) {
                    lines.add(modifiers(parameter) + (parameter.isMutable() ? "var " : "val ")
                        + path + "." + parameter.getName() + ": " + type(parameter.getTypeReference()));
                }
            }
            for (var member : cls.getDeclarations()) collect(lines, member, path);
        } else if (declaration instanceof KtNamedFunction fn) {
            lines.add(prefix + "fun " + path + text(fn.getTypeParameterList())
                + parameters(fn.getValueParameters()) + ": "
                + (fn.getTypeReference() == null && fn.getEqualsToken() == null ? "Unit" : type(fn.getTypeReference()))
                + receiver(fn.getReceiverTypeReference())
                + (fn.getTypeConstraintList() == null ? "" : " " + text(fn.getTypeConstraintList())));
        } else if (declaration instanceof KtProperty property) {
            if (property.getGetter() != null && !visible(property.getGetter())) return;
            boolean writable = property.isVar() && (property.getSetter() == null || visible(property.getSetter()));
            lines.add(prefix + (writable ? "var " : "val ") + path + ": "
                + type(property.getTypeReference()) + receiver(property.getReceiverTypeReference())
                + (writable && property.getSetter() != null && property.getSetter().hasModifier(KtTokens.PROTECTED_KEYWORD)
                    ? " protected set" : ""));
        } else if (declaration instanceof KtTypeAlias alias) {
            lines.add("typealias " + path + text(alias.getTypeParameterList()) + " = " + text(alias.getTypeReference()));
        }
    }

    private static CompilerConfiguration newConfiguration() throws Exception {
        try {
            return (CompilerConfiguration) CompilerConfiguration.class.getMethod("create").invoke(null);
        } catch (NoSuchMethodException ignored) {
        }
        try {
            var companion = CompilerConfiguration.class.getField("Companion").get(null);
            return (CompilerConfiguration) companion.getClass().getMethod("create").invoke(companion);
        } catch (NoSuchFieldException | NoSuchMethodException ignored) {
        }
        return new CompilerConfiguration();
    }

    public static void main(String[] roots) throws Exception {
        var disposable = Disposer.newDisposable();
        try {
            var environment = KotlinCoreEnvironment.createForProduction(
                disposable, newConfiguration(), EnvironmentConfigFiles.JVM_CONFIG_FILES);
            var syntax = new KtPsiFactory(environment.getProject(), false);
            var lines = new TreeSet<String>();
            for (String root : roots) {
                try (var paths = Files.walk(Path.of(root))) {
                    for (var path : paths.filter(p -> p.toString().endsWith(".kt")).toList()) {
                        var file = syntax.createFile(path.getFileName().toString(), Files.readString(path));
                        var error = PsiTreeUtil.findChildOfType(file, PsiErrorElement.class);
                        if (error != null) throw new IllegalArgumentException(path + ": " + error.getErrorDescription());
                        for (var declaration : file.getDeclarations()) {
                            collect(lines, declaration, file.getPackageFqName().asString());
                        }
                    }
                }
            }
            lines.forEach(System.out::println);
        } finally {
            Disposer.dispose(disposable);
        }
    }
}
