# Keep setup on the selected brain

For #340 and #341, read the saved brain home with each API request. Keep the running ports. Check the destination again inside the maintenance queue before changing the brain or issuing a token. Stop on lost or inconsistent settings. The original brain must retain its tokens and the selected brain must serve searches.

For #339, import documents without embeddings. The existing embedding stage owns model work so a missing model cannot undo a successful import.

<!-- 서버 시작 때 읽은 경로가 남으면 원본에 인증 토큰을 발급할 수 있다. 큐 대기 후와 토큰 변경 직전에 저장된 경로를 확인한다. -->
