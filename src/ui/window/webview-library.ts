// Path of the webview library (webview/webview built for Windows x64 with the WebView2 loader inside), taken from the
// webview-bun npm package. Imported as a file so bun build --compile embeds it in gbrain-dock.exe; bun:ffi opens it from there.
import library from "webview-bun/build/libwebview.dll" with { type: "file" };

export default library as unknown as string;
