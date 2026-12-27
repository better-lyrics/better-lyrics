// Only the parts of YouTube Music responses used by the queue and lyrics readers.
interface TextRuns {
  readonly runs?: readonly {
    readonly text: string;
    readonly navigationEndpoint?: { readonly browseEndpoint?: BrowseEndpoint };
  }[];
}

interface BrowseEndpoint {
  readonly browseId: string;
  readonly browseEndpointContextSupportedConfigs?: {
    readonly browseEndpointContextMusicConfig?: { readonly pageType: string };
  };
}

export interface ThumbnailElement {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

interface Segment<T> {
  primaryVideoStartTimeMilliseconds: T;
  counterpartVideoStartTimeMilliseconds: T;
  durationMilliseconds: T;
}

export interface QueueVideo {
  readonly videoId: string;
  readonly title?: TextRuns;
  readonly thumbnail?: { readonly thumbnails: readonly ThumbnailElement[] };
  readonly lengthText?: TextRuns;
  readonly longBylineText?: TextRuns;
  readonly shortBylineText?: TextRuns;
}

export interface QueueItem {
  readonly playlistPanelVideoRenderer?: QueueVideo;
  readonly playlistPanelVideoWrapperRenderer?: {
    readonly primaryRenderer?: { readonly playlistPanelVideoRenderer: QueueVideo };
    readonly counterpart?: readonly {
      readonly counterpartRenderer?: { readonly playlistPanelVideoRenderer: QueueVideo };
      readonly segmentMap?: { readonly segment?: readonly Segment<string>[] };
    }[];
  };
}

interface Panel {
  readonly contents: readonly QueueItem[];
}

interface QueueContent {
  readonly playlistPanelRenderer: Panel;
}

interface Tab {
  readonly tabRenderer: {
    readonly content?: { readonly musicQueueRenderer?: { readonly content?: QueueContent } };
    readonly endpoint?: { readonly browseEndpoint?: BrowseEndpoint };
    readonly unselectable?: boolean;
  };
}

export interface NextResponse {
  readonly queueDatas?: readonly { readonly content?: QueueItem }[];
  readonly contents?: {
    readonly singleColumnMusicWatchNextResultsRenderer?: {
      readonly tabbedRenderer?: { readonly watchNextTabbedResultsRenderer?: { readonly tabs?: readonly Tab[] } };
    };
  };
  readonly continuationContents?: { readonly playlistPanelContinuation?: Panel };
  readonly onResponseReceivedEndpoints?: readonly {
    readonly queueUpdateCommand?: { readonly inlineContents?: QueueContent };
  }[];
  readonly currentVideoEndpoint?: { readonly watchEndpoint?: { readonly videoId?: string } };
  readonly playerOverlays?: {
    readonly playerOverlayRenderer?: {
      readonly browserMediaSession?: { readonly browserMediaSessionRenderer?: { readonly album?: TextRuns } };
    };
  };
}

export interface BrowseResponse {
  readonly contents?: {
    readonly sectionListRenderer?: {
      readonly contents?: readonly {
        readonly musicDescriptionShelfRenderer?: { readonly description?: TextRuns; readonly footer?: TextRuns };
      }[];
    };
  };
}

export interface SegmentMap {
  segment: Segment<number>[];
  reversed?: boolean;
}

export interface VideoMetadata {
  id: string;
  title: string;
  artist: string;
  displayTitle: string;
  displayByline: string;
  album: string;
  isVideo: boolean;
  durationMs: number;
  thumbnail: ThumbnailElement;
  smallThumbnail: ThumbnailElement;
  counterpartVideoId: string | null;
  segmentMap: SegmentMap | null;
}
