import type { WorkspaceFileContentResponse } from "codex-relay/api-schema";
import { router, useLocalSearchParams } from "@/lib/app-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  useAlert,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  SafeAreaView,
  StyleSheet,
  useKeyboardState,
  View,
} from "@bake-native/react";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { WorkspaceCodeWebView } from "@/components/chat/workspace-preview/WorkspaceCodeWebView";
import { Colors, Spacing } from "@/constants/theme";
import { getWorkspaceFileContent, updateWorkspaceFileContent } from "@/lib/codex-relay-api";
import { hapticSelection } from "@/lib/haptics";
import {
  workspaceFileContentQueryKey,
  workspaceFilesQueryKeyPrefix,
} from "@/lib/workspace-file-queries";

/** What the user typed into one file and has not saved. */
type FileEdit = { path: string; text: string; workspacePath: string | undefined };

export default function WorkspaceFileEditorScreen() {
  const alerts = useAlert();
  const params = useLocalSearchParams<{ path?: string; workspacePath?: string }>();
  const path = normalizedParam(params.path);
  const workspacePath = normalizedParam(params.workspacePath);
  const queryClient = useQueryClient();
  const keyboardState = useKeyboardState();
  const keyboardAvoidingEnabled = keyboardState.visible && keyboardState.height > 120;
  const [edit, setEdit] = useState<FileEdit | null>(null);
  const fileContentQueryKey = useMemo(
    () => workspaceFileContentQueryKey(workspacePath, path ?? null),
    [path, workspacePath],
  );
  const fileContentQuery = useQuery({
    enabled: Boolean(path),
    queryFn: () => getWorkspaceFileContent({ path: path ?? "", workspacePath }),
    queryKey: fileContentQueryKey,
    staleTime: 10_000,
  });
  const fileContent = fileContentQuery.data;
  const canEditFile = Boolean(fileContent && !fileContent.binary && !fileContent.truncated);
  const savedContent = fileContent?.content ?? "";
  // An edit of another file is not shown: this screen stays mounted when its file changes.
  const draftContent =
    edit && edit.path === path && edit.workspacePath === workspacePath ? edit.text : savedContent;
  const isDirty = canEditFile && draftContent !== savedContent;
  const editorLanguage = fileContent?.language || languageFromPath(fileContent?.path ?? path ?? "");
  const lineCount = lineCountFor(draftContent);
  const saveFileMutation = useMutation({
    mutationFn: (input: FileEdit) =>
      updateWorkspaceFileContent({
        content: input.text,
        path: input.path,
        workspacePath: input.workspacePath,
      }),
    onSuccess: (nextFile, input) => {
      const nextFileContentQueryKey = workspaceFileContentQueryKey(input.workspacePath, input.path);
      queryClient.setQueryData(nextFileContentQueryKey, nextFile);
      void queryClient.invalidateQueries({ queryKey: nextFileContentQueryKey });
      void queryClient.invalidateQueries({ queryKey: workspaceFilesQueryKeyPrefix(input.workspacePath) });
      // Keep what was typed while the save ran.
      setEdit((current) =>
        current?.text === input.text &&
        current.path === input.path &&
        current.workspacePath === input.workspacePath
          ? null
          : current,
      );
      hapticSelection();
    },
  });
  const saveFileError = saveFileMutation.error;
  const isSavingFile = saveFileMutation.isPending;
  const canSaveFile = isDirty && !isSavingFile;
  const mutateSaveFile = saveFileMutation.mutate;

  const changeText = useCallback(
    (text: string) => {
      if (!path) {
        return;
      }
      // Text equal to the file is no edit, except during a save, which is about to change the file.
      setEdit(!isSavingFile && text === savedContent ? null : { path, text, workspacePath });
    },
    [isSavingFile, path, savedContent, workspacePath],
  );

  const closeEditor = useCallback(() => {
    Keyboard.dismiss();
    if (!isDirty) {
      router.back();
      return;
    }
    alerts.alert("Discard changes?", "Your unsaved edits will be lost.", [
      {
        text: "Keep Editing",
        style: "cancel",
      },
      {
        onPress: () => router.back(),
        style: "destructive",
        text: "Discard",
      },
    ]);
  }, [isDirty]);

  const saveEditing = useCallback(() => {
    if (!path || !canEditFile || !canSaveFile) {
      return;
    }
    Keyboard.dismiss();
    mutateSaveFile({ path, text: draftContent, workspacePath });
  }, [canEditFile, canSaveFile, draftContent, mutateSaveFile, path, workspacePath]);

  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.screen}>
      <KeyboardAvoidingView
        behavior="height"
        enabled={keyboardAvoidingEnabled}
        keyboardVerticalOffset={0}
        style={styles.keyboardAwareContent}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close file editor"
            onPress={closeEditor}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Icon name="back" size={18} tintColor={Colors.dark.text} />
          </Pressable>
          <View style={styles.titleGroup}>
            <ThemedText type="smallBold" numberOfLines={1} style={styles.title}>
              {fileContent?.name ?? path?.split("/").pop() ?? "File Editor"}
            </ThemedText>
            <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
              {fileContent?.path ?? path ?? "Workspace"}
            </ThemedText>
          </View>
          <Button
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSaveFile }}
            disabled={!canSaveFile}
            onPress={saveEditing}
            size="sm"
            variant="default"
            className="h-9 min-w-[62px] rounded-md px-3"
          >
            <Text variant="small">{isSavingFile ? "Saving" : "Save"}</Text>
          </Button>
        </View>

        <View style={styles.metaBar}>
          <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
            {fileContent ? `${fileMeta(fileContent)} / ${lineCount} lines` : (workspacePath ?? "")}
          </ThemedText>
        </View>

        {saveFileError ? (
          <View style={styles.noticeError}>
            <ThemedText type="small" themeColor="textSecondary">
              {errorMessage(saveFileError)}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.editorShell}>
          {!path ? (
            <EditorState title="Missing file" message="No workspace file path was provided." />
          ) : fileContentQuery.isLoading ? (
            <View style={styles.loadingState}>
              <ActivityIndicator color={Colors.dark.textSecondary} size="small" />
              <ThemedText type="small" themeColor="textSecondary">
                Loading file
              </ThemedText>
            </View>
          ) : fileContentQuery.error ? (
            <EditorState
              title="Unable to load file"
              message={errorMessage(fileContentQuery.error)}
            />
          ) : fileContent?.binary ? (
            <EditorState title="Binary file" message="This editor supports text files only." />
          ) : fileContent?.truncated ? (
            <EditorState
              title="File too large"
              message="Large truncated previews cannot be edited."
            />
          ) : fileContent ? (
            <WorkspaceCodeWebView
              key={`${fileContent.path}:editor:${fileContent.size}`}
              fill
              language={editorLanguage}
              lineNumbers
              mode="editor"
              value={draftContent}
              onChangeText={changeText}
            />
          ) : (
            <EditorState
              title="File not found"
              message="Select another file from Workspace Preview."
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function EditorState({ message, title }: { message: string; title: string }) {
  return (
    <View style={styles.emptyState}>
      <ThemedText type="smallBold">{title}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {message}
      </ThemedText>
    </View>
  );
}

function normalizedParam(value: string | string[] | undefined) {
  const rawValue = Array.isArray(value) ? value[0] : value;
  const normalized = rawValue?.trim();
  return normalized ? normalized : undefined;
}

function lineCountFor(value: string) {
  if (!value) {
    return 1;
  }
  return value.split(/\r\n|\r|\n/).length;
}

function fileMeta(file: WorkspaceFileContentResponse) {
  return [file.language || "text", formatBytes(file.size), file.truncated ? "truncated" : ""]
    .filter(Boolean)
    .join(" / ");
}

function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

function languageFromPath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  return extension || "text";
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: Colors.dark.background,
    flex: 1,
  },
  keyboardAwareContent: {
    flex: 1,
    minHeight: 0,
  },
  header: {
    alignItems: "center",
    borderBottomColor: "rgba(132, 145, 165, 0.16)",
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: Spacing.two,
    minHeight: 58,
    paddingHorizontal: Spacing.three,
  },
  iconButton: {
    alignItems: "center",
    borderRadius: 17,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    lineHeight: 19,
  },
  metaBar: {
    borderBottomColor: "rgba(132, 145, 165, 0.12)",
    borderBottomWidth: 1,
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: Spacing.three,
  },
  editorShell: {
    flex: 1,
    minHeight: 0,
    padding: Spacing.two,
  },
  loadingState: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: Spacing.two,
    justifyContent: "center",
  },
  emptyState: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderColor: "rgba(132, 145, 165, 0.2)",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.one,
    padding: Spacing.three,
  },
  noticeError: {
    backgroundColor: "rgba(255, 107, 107, 0.1)",
    borderColor: "rgba(255, 107, 107, 0.24)",
    borderRadius: 7,
    borderWidth: 1,
    marginHorizontal: Spacing.three,
    marginTop: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  pressed: {
    opacity: 0.7,
  },
});
