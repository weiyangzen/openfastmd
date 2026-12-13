; FastMD Windows NSIS installer hooks for .md / .markdown Open With & ProgId registration.
; Edition-blind: uses Tauri-supplied ${PRODUCTNAME}, ${BUNDLEID}, ${MAINBINARYNAME}, and SHCTX.

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.md" "" "${PRODUCTNAME} Markdown Document"
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.md\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${BUNDLEID}.md\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "${BUNDLEID}.md" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "${BUNDLEID}.md" ""

  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".md" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".markdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "${BUNDLEID}.md"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.md\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.md"

  DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "${BUNDLEID}.md"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.markdown\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\.markdown"

  DeleteRegKey SHCTX "Software\Classes\${BUNDLEID}.md"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  DeleteRegKey /ifempty SHCTX "Software\Classes\Applications"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x0000, p 0, p 0)'
!macroend
