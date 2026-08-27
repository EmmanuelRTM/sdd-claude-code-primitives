Feature: TubeBoard search (executable spec for R1 and R3)

  Scenario: Successful search shows cards            # R1.1, R2.1
    Given the proxy returns 12 videos for "lo-fi beats"
    When the visitor searches for "lo-fi beats"
    Then 12 video cards are displayed
    And each card shows a title, channel name and view count

  Scenario: Empty search term is rejected            # R1.2
    When the visitor submits "   "
    Then the message "Enter a search term" is shown
    And no request is sent to the proxy

  Scenario: Upstream failure stays friendly          # R3.1
    Given the proxy responds with status 502
    When the visitor searches for "chess"
    Then the message "Couldn't load videos — try again" is shown
    And a retry control is available

  Scenario: No results                               # R3.2
    Given the proxy returns 0 videos for "zzzzqqqq"
    When the visitor searches for "zzzzqqqq"
    Then the message "No videos found for 'zzzzqqqq'" is shown

  Scenario: a non-Latin search term survives the round trip  # R1.1, R3.2 — edge case "non-Latin scripts"
    Given the proxy returns 0 videos for "日本語 音楽 ライブ 演奏 高音質 作業用 深夜 勉強 集中 リラックス 二千二十六年 夏 最新 まとめ"
    When the visitor searches for "日本語 音楽 ライブ 演奏 高音質 作業用 深夜 勉強 集中 リラックス 二千二十六年 夏 最新 まとめ"
    Then the proxy and the provider both received "日本語 音楽 ライブ 演奏 高音質 作業用 深夜 勉強 集中 リラックス 二千二十六年 夏 最新 まとめ" unchanged
    And "日本語 音楽 ライブ 演奏 高音質 作業用 深夜 勉強 集中 リラックス 二千二十六年 夏 最新 まとめ" was accepted, never rejected for the length of its encoding
    And the message "No videos found for '日本語 音楽 ライブ 演奏 高音質 作業用 深夜 勉強 集中 リラックス 二千二十六年 夏 最新 まとめ'" is shown
