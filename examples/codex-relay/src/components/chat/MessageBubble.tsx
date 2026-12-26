import type { ChatMessage } from "codex-relay/api-schema";
import { useRouter } from "@/lib/app-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  useAlert,
  Image,
  NativeModuleRegistry,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "@bake-native/react";
import type { Clipboard } from "../../../native/clipboard/Clipboard.native";
import type { FileSystem } from "../../../native/file-system/FileSystem.native";
import { EnrichedMarkdown, type MarkdownStyle } from "@/components/ui/markdown";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Fonts, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { codexRelayImageRequestHeaders, resolveCodexRelayImageUrl } from "@/lib/codex-relay-api";
import { hapticSelection } from "@/lib/haptics";

import { PromptMarkdownText } from "./PromptMarkdownText";
import { ProtocolActivityCard } from "./ProtocolActivityCard";
import { messageSegmentRenderKey } from "./message-segment-key";
import {
  messageCodeContentForRender,
  messageMarkdownContentForRender,
} from "./message-markdown-content";
import type { WorkspaceMarkdownPreviewTarget } from "./workspace-preview/markdown-target";

const DATA_URI_PATTERN = /data:[^;\s]+;base64,[A-Za-z0-9+/=\n\r]+/g;
const FENCED_CODE_FENCE_PATTERN = /^```([^`]*)\s*$/;
const MAX_DISPLAY_LENGTH = 4000;
const MAX_LINE_LENGTH = 220;
const SHIKI_CODE_BLOCK_FONT_SIZE = 11;
const SHIKI_CODE_BLOCK_LINE_HEIGHT = 16;
const MARKDOWN_ATTACHMENT_EXTENSIONS = new Set(["markdown", "md", "mdx"]);
const IMAGE_ATTACHMENT_EXTENSIONS = new Set(["gif", "heic", "heif", "jpg", "jpeg", "png", "webp"]);
const imageDownloadPromises = new Map<string, Promise<void>>();

const userPromptMarkdownStyle: MarkdownStyle = {
  link: {
    color: "#7CC7FF",
    underline: false,
  },
  paragraph: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 0,
    marginTop: 0,
  },
};

type MarkdownSegment =
  | { content: string; kind: "markdown" }
  | { code: string; kind: "code"; language: string };

export const MessageBubble = memo(function MessageBubble({
  message,
  onMessageCopied,
  onMessageRewind,
  onOpenMarkdownAttachment,
}: {
  message: ChatMessage;
  onMessageCopied?: () => void;
  onMessageRewind?: (message: ChatMessage) => void;
  onOpenMarkdownAttachment?: (target: WorkspaceMarkdownPreviewTarget) => void;
}) {
  const alerts = useAlert();
  const theme = useTheme();
  const isUser = message.role === "user";
  const isAssistant = message.role === "assistant";
  const isError = message.role === "error";
  const isMeta =
    message.role === "status" || message.role === "tool" || message.role === "reasoning";
  const messageContent = message.content;
  const messageAttachments = message.details?.attachments;
  const supportsAttachments = isUser || isAssistant;
  const imageUris = useMemo(
    () => (supportsAttachments ? messageImageUris(messageAttachments) : []),
    [supportsAttachments, messageAttachments],
  );
  const markdownAttachments = useMemo(
    () =>
      supportsAttachments
        ? messageMarkdownAttachments(messageAttachments, isAssistant ? message.content : "")
        : [],
    [isAssistant, supportsAttachments, message.content, messageAttachments],
  );
  const displayContent = useMemo(
    () => (isUser ? formatUserContent(messageContent, imageUris.length > 0) : messageContent),
    [isUser, messageContent, imageUris.length],
  );
  const copyMarkdown = useMemo(
    () => messageMarkdownForClipboard(message.role, message.content, imageUris.length > 0),
    [imageUris.length, message.content, message.role],
  );
  const goalPrompt = useMemo(
    () => (isUser ? parseGoalPrompt(displayContent) : undefined),
    [isUser, displayContent],
  );
  const markdownSegments = useMemo(
    () => (isAssistant ? parseMarkdownSegments(message.content || " ") : []),
    [isAssistant, message.content],
  );
  const timestamp = useMemo(() => formatMessageTime(message.createdAt), [message.createdAt]);
  const [isCopied, setCopied] = useState(false);
  const handleCopyPress = useCallback(() => {
    if (!copyMarkdown) {
      return;
    }

    hapticSelection();
    setCopied(true);
    onMessageCopied?.();
    const copyText = async () => {
      const clipboard = NativeModuleRegistry.get<Clipboard>("Clipboard");
      if (clipboard) {
        await clipboard.writeText(copyMarkdown);
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(copyMarkdown);
      }
    };
    copyText().catch((caught: unknown) => {
      setCopied(false);
      alerts.alert("Copy failed", copyFailureMessage(caught));
    });
  }, [copyMarkdown, onMessageCopied]);

  useEffect(() => {
    if (!isCopied) {
      return;
    }

    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [isCopied]);

  const assistantMarkdownStyle = useMemo<MarkdownStyle>(
    () => ({
      blockquote: {
        backgroundColor: "rgba(95, 167, 255, 0.08)",
        borderColor: "#5fa7ff",
        borderWidth: 2,
        color: theme.text,
        gapWidth: 8,
        marginBottom: 10,
      },
      code: {
        backgroundColor: "rgba(255, 255, 255, 0.07)",
        borderColor: "rgba(255, 255, 255, 0.12)",
        color: "#D7E0EA",
        fontSize: 13,
      },
      codeBlock: {
        backgroundColor: theme.backgroundSelected,
        borderColor: "rgba(132, 145, 165, 0.25)",
        borderRadius: 8,
        color: theme.text,
        fontSize: 13,
        lineHeight: 19,
        padding: 10,
      },
      h1: {
        color: theme.text,
        fontSize: 18,
        fontWeight: "600",
        lineHeight: 24,
        marginBottom: 10,
        marginTop: 0,
      },
      h2: {
        color: theme.text,
        fontSize: 16,
        fontWeight: "600",
        lineHeight: 22,
        marginBottom: 6,
        marginTop: 10,
      },
      h3: {
        color: theme.text,
        fontSize: 14,
        fontWeight: "600",
        lineHeight: 20,
        marginBottom: 5,
        marginTop: 8,
      },
      link: {
        color: "#5fa7ff",
        underline: false,
      },
      list: {
        color: theme.text,
        fontSize: 14,
        gapWidth: 8,
        lineHeight: 21,
        markerColor: theme.textSecondary,
        marginBottom: 8,
        marginLeft: 16,
      },
      paragraph: {
        color: theme.text,
        fontSize: 14,
        lineHeight: 21,
        marginBottom: 8,
        marginTop: 0,
      },
      strong: {
        color: theme.text,
      },
    }),
    [theme.backgroundSelected, theme.text, theme.textSecondary],
  );

  if (isProtocolActivity(message)) {
    return (
      <View style={styles.protocolRow}>
        <ProtocolActivityCard message={message} />
      </View>
    );
  }

  if (isMeta) {
    return (
      <View style={styles.metaRow}>
        <ThemedText className="whitespace-pre-wrap" type="code" themeColor="textSecondary" numberOfLines={4}>
          {displayContent}
        </ThemedText>
      </View>
    );
  }

  if (goalPrompt) {
    return (
      <View style={[styles.row, styles.userRow]}>
        <View style={styles.goalPromptStack}>
          <View style={styles.goalLabelPill}>
            <Icon name="goal" size={12} tintColor="rgba(255, 255, 255, 0.66)" strokeWidth={2} />
            <NativeText style={styles.goalLabel}>
              Goal
            </NativeText>
          </View>
          <View style={styles.goalValueBubble}>
            <PromptMarkdownText
              color="#F2F2F2"
              fontSize={14}
              lineHeight={20}
              markdownStyle={userPromptMarkdownStyle}
              prompt={goalPrompt}
              selectable
              skills={[]}
            />
          </View>
          <MessageAttachments
            imageUris={imageUris}
            markdownAttachments={markdownAttachments}
            messageId={message.id}
            onOpenMarkdownAttachment={onOpenMarkdownAttachment}
          />
          <MessageFooter
            canCopy={copyMarkdown.length > 0}
            isCopied={isCopied}
            onCopyPress={handleCopyPress}
            onRewindPress={
              onMessageRewind && message.turnId ? () => onMessageRewind(message) : undefined
            }
            timestamp={timestamp}
            variant="user"
          />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.row, isUser ? styles.userRow : styles.assistantRow]}>
      <View
        style={[
          styles.bubble,
          isUser && styles.userBubble,
          isAssistant && styles.assistantBubble,
          isError && styles.errorBubble,
        ]}
      >
        {isAssistant ? (
          <View style={styles.assistantContent}>
            <ThemedText type="code" themeColor="textSecondary" style={styles.assistantLabel}>
              Codex
            </ThemedText>
            {markdownSegments.map((segment, index) =>
              segment.kind === "code" ? (
                <HighlightedCodeBlock
                  key={messageSegmentRenderKey(segment, index)}
                  code={segment.code}
                  deferHighlight={message.state === "streaming"}
                  language={segment.language}
                />
              ) : (
                <EnrichedMarkdown
                  allowFontScaling={false}
                  key={messageSegmentRenderKey(segment, index)}
                  markdown={messageMarkdownContentForRender(segment.content)}
                  markdownStyle={assistantMarkdownStyle}
                  selectable
                  streaming={message.state === "streaming"}
                />
              ),
            )}
            <MessageAttachments
              imageUris={imageUris}
              markdownAttachments={markdownAttachments}
              messageId={message.id}
              onOpenMarkdownAttachment={onOpenMarkdownAttachment}
            />
            <MessageFooter
              canCopy={copyMarkdown.length > 0}
              isCopied={isCopied}
              onCopyPress={handleCopyPress}
              timestamp={timestamp}
              variant="assistant"
            />
          </View>
        ) : (
          <View style={styles.userContent}>
            {displayContent ? (
              <PromptMarkdownText
                color="#F2F2F2"
                fontSize={14}
                lineHeight={20}
                markdownStyle={userPromptMarkdownStyle}
                prompt={displayContent}
                selectable
                skills={[]}
              />
            ) : null}
            <MessageAttachments
              imageUris={imageUris}
              markdownAttachments={markdownAttachments}
              messageId={message.id}
              onOpenMarkdownAttachment={onOpenMarkdownAttachment}
            />
          </View>
        )}
        {!isAssistant ? (
          <MessageFooter
            canCopy={copyMarkdown.length > 0}
            isCopied={isCopied}
            onCopyPress={handleCopyPress}
            onRewindPress={
              isUser && onMessageRewind && message.turnId
                ? () => onMessageRewind(message)
                : undefined
            }
            timestamp={timestamp}
            variant={isUser ? "user" : "assistant"}
          />
        ) : null}
      </View>
    </View>
  );
});

function MessageFooter({
  canCopy,
  isCopied,
  onCopyPress,
  onRewindPress,
  timestamp,
  variant,
}: {
  canCopy: boolean;
  isCopied: boolean;
  onCopyPress: () => void;
  onRewindPress?: () => void;
  timestamp: string;
  variant: "assistant" | "user";
}) {
  const isUser = variant === "user";
  const iconTint = isUser ? "rgba(255, 255, 255, 0.72)" : "rgba(214, 222, 232, 0.62)";

  return (
    <View style={[styles.messageFooter, isUser && styles.userMessageFooter]}>
      <ThemedText
        type="code"
        themeColor={isUser ? undefined : "textSecondary"}
        style={[styles.timestamp, isUser && styles.userTimestamp]}
      >
        {timestamp}
      </ThemedText>
      <Pressable
        accessibilityLabel={isCopied ? "Copied message Markdown" : "Copy message Markdown"}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canCopy }}
        disabled={!canCopy}
        onPress={onCopyPress}
        style={({ pressed }) => [
          styles.copyButton,
          isUser && styles.userCopyButton,
          isCopied && styles.copyButtonCopied,
          !canCopy && styles.copyButtonDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Icon name={isCopied ? "check" : "copy"} size={12} tintColor={iconTint} strokeWidth={2.2} />
      </Pressable>
      {onRewindPress ? (
        <Pressable
          accessibilityLabel="Rewind chat to before this message"
          accessibilityRole="button"
          onPress={onRewindPress}
          style={({ pressed }) => [
            styles.copyButton,
            isUser && styles.userCopyButton,
            pressed && styles.pressed,
          ]}
        >
          <Icon name="rewind" size={12} tintColor={iconTint} strokeWidth={2.2} />
        </Pressable>
      ) : null}
    </View>
  );
}

function formatUserContent(content: string, hasImages = false) {
  if (!content) {
    return "";
  }

  const normalizedLines = normalizeUserMarkdownContent(content, hasImages, true);

  if (normalizedLines.length <= MAX_DISPLAY_LENGTH) {
    return normalizedLines;
  }

  return `${normalizedLines.slice(0, MAX_DISPLAY_LENGTH).trimEnd()}\n\n[Message preview truncated]`;
}

function formatUserCopyMarkdown(content: string, hasImages = false) {
  return normalizeUserMarkdownContent(content, hasImages, false).trimEnd();
}

function normalizeUserMarkdownContent(content: string, hasImages: boolean, truncateLines: boolean) {
  let attachmentIndex = 0;
  const replacedDataUris = content
    .replace(/\n*Attached image \d+(?: \([^)]+\))?:\n?data:[^;\s]+;base64,[A-Za-z0-9+/=\n\r]+/g, "")
    .replace(/\n*Attached image \d+(?: \([^)]+\))?(?=\n|$)/g, "")
    .replace(DATA_URI_PATTERN, () => {
      attachmentIndex += 1;
      return `[Embedded image ${attachmentIndex}]`;
    });

  const normalizedLines = replacedDataUris
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (truncateLines ? truncateLine(line) : line))
    .join("\n")
    .trim();

  if (hasImages && normalizedLines === "Please use the attached image(s) as context.") {
    return "";
  }

  return normalizedLines;
}

function messageMarkdownForClipboard(
  role: ChatMessage["role"],
  messageContent: string,
  hasImages: boolean,
) {
  if (role === "user") {
    const content = formatUserCopyMarkdown(messageContent, hasImages);
    return parseGoalPrompt(content) ?? content;
  }

  return messageContent.trimEnd();
}

function copyFailureMessage(error: unknown) {
  return error instanceof Error ? error.message : "The message could not be copied.";
}

function parseGoalPrompt(content: string) {
  const match = content.match(/^\/goal(?:\s+)([\s\S]*\S)\s*$/i);
  return match?.[1]?.trim();
}

function messageImageUris(attachments: unknown) {
  const uris = attachmentImageUris(attachments);
  return [...new Set(uris)];
}

function messageMarkdownAttachments(attachments: unknown, content = "") {
  const attachmentTargets = attachmentMarkdownTargets(attachments);
  const targets = attachmentTargets.length > 0 ? attachmentTargets : markdownLinkTargets(content);
  const seen = new Set<string>();
  return targets.filter((target) => {
    if (seen.has(target.path)) {
      return false;
    }
    seen.add(target.path);
    return true;
  });
}

function markdownLinkTargets(content: string): WorkspaceMarkdownPreviewTarget[] {
  const targets: WorkspaceMarkdownPreviewTarget[] = [];
  for (const match of content.matchAll(/\[([^\]]+)]\(([^)]+)\)/g)) {
    if (match.index !== undefined && content[match.index - 1] === "!") {
      continue;
    }

    const destination = markdownLinkDestination(match[2] ?? "");
    if (!destination || !MARKDOWN_ATTACHMENT_EXTENSIONS.has(fileExtension(destination) ?? "")) {
      continue;
    }

    targets.push({
      name: markdownLinkLabel(match[1] ?? "") || fileNameFromPath(destination),
      path: destination,
    });
  }
  return targets;
}

function markdownLinkDestination(value: string) {
  const trimmed = value.trim().replace(/^<|>$/g, "");
  const destination = trimmed.match(/^(\S+)/)?.[1] ?? "";
  if (/^https?:\/\//i.test(destination)) {
    return undefined;
  }
  return destination;
}

function markdownLinkLabel(value: string) {
  return value
    .replace(/\\([\\[\]()`*_{}#+\-.!])/g, "$1")
    .replace(/!\[[^\]]*]\([^)]+\)/g, "")
    .trim();
}

function attachmentImageUris(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((attachment) => {
    if (!attachment || typeof attachment !== "object") {
      return [];
    }
    if (!isImageAttachment(attachment)) {
      return [];
    }
    const url = "url" in attachment ? attachment.url : undefined;
    return typeof url === "string" && url.length > 0 ? [resolveCodexRelayImageUrl(url)] : [];
  });
}

function attachmentMarkdownTargets(value: unknown): WorkspaceMarkdownPreviewTarget[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((attachment) => {
    if (!attachment || typeof attachment !== "object" || !isMarkdownAttachment(attachment)) {
      return [];
    }

    const path =
      attachmentStringValue(attachment, "path") ?? attachmentStringValue(attachment, "url");
    if (!path) {
      return [];
    }

    return [
      {
        name: attachmentStringValue(attachment, "name") ?? fileNameFromPath(path),
        path,
      },
    ];
  });
}

function isMarkdownAttachment(attachment: object) {
  if (isImageAttachment(attachment)) {
    return false;
  }

  const type = attachmentStringValue(attachment, "type")?.toLowerCase();
  const mimeType = attachmentStringValue(attachment, "mimeType")?.toLowerCase();
  const name = attachmentStringValue(attachment, "name");
  const path = attachmentStringValue(attachment, "path");
  const url = attachmentStringValue(attachment, "url");
  const extension = fileExtension(name ?? path ?? url ?? "");

  return (
    type === "document" ||
    type === "file" ||
    type === "localfile" ||
    mimeType === "text/markdown" ||
    mimeType === "text/x-markdown" ||
    mimeType === "application/markdown" ||
    (extension ? MARKDOWN_ATTACHMENT_EXTENSIONS.has(extension) : false)
  );
}

function isImageAttachment(attachment: object) {
  const type = attachmentStringValue(attachment, "type")?.toLowerCase();
  const mimeType = attachmentStringValue(attachment, "mimeType")?.toLowerCase();
  const name = attachmentStringValue(attachment, "name");
  const path = attachmentStringValue(attachment, "path");
  const url = attachmentStringValue(attachment, "url");
  const extension = fileExtension(name ?? path ?? url ?? "");

  return (
    type === "image" ||
    Boolean(mimeType?.startsWith("image/")) ||
    Boolean(url?.startsWith("data:image/")) ||
    (extension ? IMAGE_ATTACHMENT_EXTENSIONS.has(extension) : false)
  );
}

function attachmentStringValue(attachment: object, key: string) {
  const value = (attachment as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function fileNameFromPath(path: string) {
  const withoutQuery = path.split("?")[0] ?? path;
  const normalized = withoutQuery.replace(/\\/g, "/");
  const name = normalized.split("/").filter(Boolean).pop();
  return name ? decodeFilePathSegment(name) : "Markdown document";
}

function fileExtension(path: string) {
  const name = fileNameFromPath(path);
  const extension = name.match(/\.([^.]+)$/)?.[1];
  return extension?.toLowerCase();
}

function decodeFilePathSegment(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function downloadImageFile(fileUri: string, uri: string) {
  const existingDownload = imageDownloadPromises.get(fileUri);
  if (existingDownload) {
    return existingDownload;
  }

  const downloadPromise = (async () => {
    const fileSystem = NativeModuleRegistry.get<FileSystem>("FileSystem");
    if (!fileSystem) {
      throw new Error("FileSystem module is unavailable");
    }
    const result = await fileSystem.downloadFile(uri, fileUri, {
      headers: codexRelayImageRequestHeaders(),
    });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`Image request failed with ${result.status}`);
    }
  })().finally(() => {
    if (imageDownloadPromises.get(fileUri) === downloadPromise) {
      imageDownloadPromises.delete(fileUri);
    }
  });
  imageDownloadPromises.set(fileUri, downloadPromise);
  return downloadPromise;
}

function MessageAttachments({
  imageUris,
  markdownAttachments,
  messageId,
  onOpenMarkdownAttachment,
}: {
  imageUris: string[];
  markdownAttachments: WorkspaceMarkdownPreviewTarget[];
  messageId: string;
  onOpenMarkdownAttachment?: (target: WorkspaceMarkdownPreviewTarget) => void;
}) {
  if (imageUris.length === 0 && markdownAttachments.length === 0) {
    return null;
  }

  return (
    <>
      {imageUris.length > 0 ? (
        <View style={styles.messageImageGrid}>
          {imageUris.map((uri, index) => (
            <AttachmentImage
              accessibilityLabel={`Open attached image ${index + 1}`}
              key={`${messageId}-image-${uri}`}
              uri={uri}
              style={styles.messageImage}
            />
          ))}
        </View>
      ) : null}
      {markdownAttachments.length > 0 ? (
        <View style={styles.messageDocumentStack}>
          {markdownAttachments.map((attachment) => (
            <MarkdownAttachmentCard
              key={`${messageId}-markdown-${attachment.path}`}
              attachment={attachment}
              onOpen={onOpenMarkdownAttachment}
            />
          ))}
        </View>
      ) : null}
    </>
  );
}

function MarkdownAttachmentCard({
  attachment,
  onOpen,
}: {
  attachment: WorkspaceMarkdownPreviewTarget;
  onOpen?: (target: WorkspaceMarkdownPreviewTarget) => void;
}) {
  const extension = fileExtension(attachment.name ?? attachment.path)?.toUpperCase() ?? "MD";

  return (
    <Pressable
      accessibilityLabel={`Open ${attachment.name ?? attachment.path}`}
      accessibilityRole="button"
      disabled={!onOpen}
      onPress={() => {
        if (!onOpen) {
          return;
        }
        hapticSelection();
        onOpen(attachment);
      }}
      style={({ pressed }) => [
        styles.messageDocumentCard,
        !onOpen && styles.messageDocumentCardDisabled,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.messageDocumentIcon}>
        <Icon name="file" size={18} tintColor="#F2F2F2" />
      </View>
      <View style={styles.messageDocumentTextGroup}>
        <ThemedText type="smallBold" style={styles.messageDocumentName} numberOfLines={1}>
          {attachment.name ?? fileNameFromPath(attachment.path)}
        </ThemedText>
        <ThemedText type="code" style={styles.messageDocumentMeta} numberOfLines={1}>
          Document · {extension}
        </ThemedText>
      </View>
      <View style={styles.messageDocumentOpenButton}>
        <ThemedText type="smallBold" style={styles.messageDocumentOpenLabel}>
          Open
        </ThemedText>
        <Icon name="expand" size={13} tintColor="rgba(255, 255, 255, 0.76)" />
      </View>
    </Pressable>
  );
}

function AttachmentImage({
  accessibilityLabel,
  style,
  uri,
}: {
  accessibilityLabel: string;
  style: ViewStyle;
  uri: string;
}) {
  const { push } = useRouter();
  const [localUri, setLocalUri] = useState(uri.startsWith("file:") ? uri : "");

  useEffect(() => {
    if (uri.startsWith("file:")) {
      setLocalUri(uri);
      return;
    }

    let cancelled = false;

    async function loadImage() {
      try {
        const fileSystem = NativeModuleRegistry.get<FileSystem>("FileSystem");
        if (fileSystem) {
          const cacheDirectory = `${fileSystem.cacheDirectory}codex-relay-images/`;
          await fileSystem.makeDirectory(cacheDirectory, { intermediates: true }).catch(
            () => undefined,
          );
          const fileUri = `${cacheDirectory}${stableImageCacheKey(uri)}${imageFileExtension(uri)}`;
          const info = await fileSystem.getInfo(fileUri).catch(() => ({ exists: false }));
          if (!info.exists) {
            await downloadImageFile(fileUri, uri);
          }
          if (!cancelled) {
            setLocalUri(fileUri);
          }
          return;
        }
        // Fallback: direct URI (e.g. web or hosts without FileSystem)
        if (!cancelled) {
          setLocalUri(uri);
        }
      } catch {
        if (!cancelled) {
          setLocalUri("");
        }
      }
    }

    setLocalUri("");
    void loadImage();

    return () => {
      cancelled = true;
    };
  }, [uri]);

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      disabled={!localUri}
      onPress={() => {
        if (!localUri) {
          return;
        }
        push({
          pathname: "/image-viewer",
          params: {
            title: accessibilityLabel,
            uri: localUri,
          },
        });
      }}
      style={styles.messageImageButton}
    >
      {localUri ? (
        <Image resizeMode="cover" source={{ uri: localUri }} style={style} />
      ) : (
        <View style={style} />
      )}
    </Pressable>
  );
}

function stableImageCacheKey(value: string) {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return `image-${(hash >>> 0).toString(16)}`;
}

function imageFileExtension(uri: string) {
  const path = uri.split("?")[0] ?? "";
  const match = path.match(/\.(png|jpe?g|gif|webp|heic|heif)$/i);
  return match ? `.${match[1].toLowerCase()}` : ".img";
}

function truncateLine(line: string) {
  if (line.length <= MAX_LINE_LENGTH) {
    return line;
  }

  const head = line.slice(0, 160).trimEnd();
  const tail = line.slice(-48).trimStart();
  return `${head} ... ${tail}`;
}

function parseMarkdownSegments(markdown: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const markdownLines: string[] = [];
  const codeLines: string[] = [];
  let codeLanguage = "";
  let isInCodeBlock = false;

  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const fenceMatch = line.match(FENCED_CODE_FENCE_PATTERN);
    if (fenceMatch) {
      if (isInCodeBlock) {
        segments.push({
          code: messageCodeContentForRender(codeLines.join("\n")),
          kind: "code",
          language: codeLanguage,
        });
        codeLines.length = 0;
        codeLanguage = "";
        isInCodeBlock = false;
      } else {
        if (markdownLines.length > 0) {
          segments.push({
            content: markdownLines.join("\n"),
            kind: "markdown",
          });
          markdownLines.length = 0;
        }
        codeLanguage = normalizeCodeLanguage(fenceMatch[1] ?? "");
        isInCodeBlock = true;
      }

      continue;
    }

    if (isInCodeBlock) {
      codeLines.push(line);
    } else {
      markdownLines.push(line);
    }
  }

  if (isInCodeBlock) {
    segments.push({
      code: messageCodeContentForRender(codeLines.join("\n")),
      kind: "code",
      language: codeLanguage,
    });
  }

  if (markdownLines.length > 0) {
    segments.push({
      content: markdownLines.join("\n"),
      kind: "markdown",
    });
  }

  return segments.length > 0 ? segments : [{ content: markdown, kind: "markdown" }];
}

function normalizeCodeLanguage(value: string) {
  return value.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
}

export const HighlightedCodeBlock = memo(function HighlightedCodeBlock({
  code,
  deferHighlight = false,
  language,
}: {
  code: string;
  deferHighlight?: boolean;
  language: string;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.codeBlockFrame,
        {
          backgroundColor: theme.backgroundSelected,
          borderColor: "rgba(132, 145, 165, 0.25)",
        },
      ]}
    >
      {language ? (
        <NativeText
          style={[styles.codeBlockLanguage, { color: theme.textSecondary }]}
        >
          {language}
        </NativeText>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <HighlightedCodeText
          code={code}
          deferHighlight={deferHighlight}
          language={language}
          selectable
        />
      </ScrollView>
    </View>
  );
});

export const HighlightedCodeText = memo(function HighlightedCodeText({
  code,
  style,
}: {
  code: string;
  deferHighlight?: boolean;
  language: string;
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const theme = useTheme();
  const plainLines = useMemo(() => code.split("\n"), [code]);

  return (
    <NativeText className="whitespace-pre-wrap" style={[styles.codeBlockText, { color: theme.text }, style]}>
      {plainLines.map((line, lineIndex) => (
        <NativeText key={`plain-line-${lineIndex}`} style={styles.codeBlockTextFragment}>
          {line}
          {lineIndex < plainLines.length - 1 ? "\n" : ""}
        </NativeText>
      ))}
    </NativeText>
  );
});

function formatMessageTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

const styles = StyleSheet.create({
  row: {
    marginVertical: Spacing.two,
  },
  userRow: {
    alignItems: "flex-end",
  },
  assistantRow: {
    alignItems: "stretch",
  },
  bubble: {
    borderRadius: 18,
    maxWidth: "92%",
    overflow: "hidden",
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  userBubble: {
    backgroundColor: "rgba(56, 56, 56, 0.8)",
    borderColor: "rgba(255, 255, 255, 0.09)",
    borderWidth: 1,
    maxWidth: "82%",
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  assistantBubble: {
    maxWidth: "100%",
    overflow: "visible",
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  assistantContent: {
    paddingHorizontal: 0,
  },
  errorBubble: {
    backgroundColor: "rgba(216, 79, 79, 0.16)",
    borderColor: "rgba(216, 79, 79, 0.38)",
    borderWidth: 1,
  },
  userContent: {
    gap: Spacing.two,
  },
  goalPromptStack: {
    alignItems: "flex-end",
    gap: 7,
    maxWidth: "82%",
  },
  goalLabelPill: {
    alignItems: "center",
    backgroundColor: "rgba(42, 42, 42, 0.92)",
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    height: 28,
    paddingLeft: 10,
    paddingRight: 12,
  },
  goalLabel: {
    color: "rgba(255, 255, 255, 0.9)",
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    lineHeight: 16,
  },
  goalValueBubble: {
    backgroundColor: "rgba(56, 56, 56, 0.8)",
    borderColor: "rgba(255, 255, 255, 0.09)",
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  messageImageGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
  },
  messageImage: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 12,
    height: 156,
    overflow: "hidden",
    width: 156,
  },
  messageImageButton: {
    borderRadius: 12,
  },
  messageDocumentStack: {
    gap: Spacing.one,
    marginBottom: 3,
    marginTop: 9,
  },
  messageDocumentCard: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: Spacing.two,
    minHeight: 58,
    padding: Spacing.two,
  },
  messageDocumentCardDisabled: {
    opacity: 0.72,
  },
  messageDocumentIcon: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.28)",
    borderRadius: 8,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  messageDocumentTextGroup: {
    flex: 1,
    minWidth: 0,
  },
  messageDocumentName: {
    color: "#F2F2F2",
    fontSize: 13,
    lineHeight: 18,
  },
  messageDocumentMeta: {
    color: "rgba(255, 255, 255, 0.62)",
    fontSize: 11,
    lineHeight: 15,
  },
  messageDocumentOpenButton: {
    alignItems: "center",
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: 3,
    minHeight: 30,
    paddingHorizontal: 10,
  },
  messageDocumentOpenLabel: {
    color: "#F2F2F2",
    fontSize: 12,
    lineHeight: 16,
  },
  assistantLabel: {
    marginBottom: Spacing.one,
    opacity: 0.7,
  },
  messageFooter: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    marginTop: 4,
  },
  userMessageFooter: {
    alignSelf: "flex-end",
  },
  timestamp: {
    opacity: 0.55,
  },
  userTimestamp: {
    color: "rgba(255, 255, 255, 0.68)",
    fontSize: 10,
  },
  copyButton: {
    alignItems: "center",
    borderRadius: 8,
    height: 22,
    justifyContent: "center",
    marginLeft: -1,
    width: 22,
  },
  userCopyButton: {
    marginRight: -4,
  },
  copyButtonCopied: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  copyButtonDisabled: {
    opacity: 0.36,
  },
  protocolRow: {
    alignSelf: "stretch",
    marginVertical: 3,
  },
  metaRow: {
    alignSelf: "center",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderRadius: 14,
    marginVertical: Spacing.one,
    maxWidth: "90%",
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  pressed: {
    opacity: 0.7,
  },
  codeBlockFrame: {
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
    marginTop: 2,
    overflow: "hidden",
  },
  codeBlockLanguage: {
    borderWidth: 0,
    borderStyle: "solid",
    borderBottomColor: "rgba(132, 145, 165, 0.18)",
    borderBottomWidth: 1,
    fontFamily: Fonts.mono,
    fontSize: 11,
    lineHeight: 16,
    paddingHorizontal: 8,
    paddingTop: 7,
    paddingBottom: 6,
    textTransform: "uppercase",
  },
  codeBlockText: {
    fontFamily: Fonts.mono,
    fontSize: SHIKI_CODE_BLOCK_FONT_SIZE,
    lineHeight: SHIKI_CODE_BLOCK_LINE_HEIGHT,
    minWidth: "100%",
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  codeBlockTextFragment: {
    fontFamily: Fonts.mono,
    fontSize: SHIKI_CODE_BLOCK_FONT_SIZE,
    lineHeight: SHIKI_CODE_BLOCK_LINE_HEIGHT,
  },
});

function isProtocolActivity(message: ChatMessage) {
  return (
    message.kind === "commandExecution" ||
    message.kind === "fileChange" ||
    message.kind === "plan" ||
    message.kind === "approvalRequest" ||
    message.kind === "structuredUserInput" ||
    message.kind === "subagentAction" ||
    message.kind === "thinking" ||
    message.kind === "toolActivity" ||
    message.kind === "webSearch"
  );
}
