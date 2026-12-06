import XCTest
@testable import ShotCheckCore

final class RulesTests: XCTestCase {
    let checker = Checker()

    func rules(_ lines: String...) -> [String] { checker.check(lines.map { TextLine($0) }).map(\.rule) }
    func matches(_ lines: String...) -> [String] { checker.check(lines.map { TextLine($0) }).map(\.match) }

    // The screenshot that got Moonwalk 1.1 rejected on Dec 4, 2026, as text recognition read it.
    func testTheFrameAppleRejected() {
        let findings = checker.check([TextLine("$14.99 once."), TextLine("iPhone, iPad and Mac."), TextLine("Unlock for $14.99")])
        XCTAssertEqual(findings.map(\.rule), ["price"])
        XCTAssertEqual(findings.first?.severity, .error)
        XCTAssertEqual(findings.first?.guideline, "2.3.7")
    }

    func testPricesInManyForms() {
        for said in ["$14.99", "$ 2.99", "€9,99", "9,99 €", "£4.99", "¥1,200", "₹499", "USD 14.99", "14.99 USD",
                     "Only 3 dollars", "R$ 29,90", "$1,299.99", "CHF 12.00", "₩5,500"] {
            XCTAssertEqual(rules(said), ["price"], said)
        }
    }

    // Vision sometimes reads "$" as "S". An amount with cents and a billing word is still a price.
    func testPriceWithoutTheSign() {
        XCTAssertEqual(rules("S14.99 once"), ["price"])
        XCTAssertEqual(rules("4.99/month"), ["price"])
        XCTAssertEqual(rules("2.99 per month"), ["price"])
        XCTAssertEqual(rules("29.99 a year"), ["price"])
    }

    // A price split over two lines by the recognizer.
    func testPriceAcrossLines() {
        XCTAssertEqual(rules("Pay 14.99", "once"), ["price"])
    }

    func testOrdinaryNumbersAreNotPrices() {
        for said in ["Version 2.3", "4.8 stars", "Step 1.5", "100% on device", "iOS 18.2", "12:30 PM", "3 of 4",
                     "Save 2 hours a week", "5,000 guides made", "macOS 15"] {
            XCTAssertEqual(rules(said), [], said)
        }
    }

    func testFree() {
        XCTAssertEqual(rules("Free to start"), ["free"])
        XCTAssertEqual(rules("Try it free"), ["free"])
        XCTAssertEqual(rules("FREE"), ["free"])
        XCTAssertEqual(rules("Kostenlos testen"), ["free"])
        XCTAssertEqual(rules("無料で始める"), ["free"])
        XCTAssertEqual(checker.check([TextLine("Free")]).first?.severity, .warning)
    }

    func testFreeThatIsNotAPrice() {
        for said in ["Hands-free", "Ad-free reading", "Distraction-free writing", "Free up space", "Freeform notes",
                     "Freedom to roam", "Free of ads", "Stress free mornings", "Feel free to ask", "Freehand drawing"] {
            XCTAssertEqual(rules(said), [], said)
        }
    }

    func testDiscounts() {
        XCTAssertEqual(rules("50% off this week"), ["discount"])
        XCTAssertEqual(rules("Limited time"), ["discount"])
        XCTAssertEqual(rules("Now on sale"), ["discount"])
        XCTAssertEqual(rules("Sale"), [])   // a word in a shop app's UI, not a claim
    }

    func testOtherPlatforms() {
        XCTAssertEqual(rules("Also on Android"), ["other-platforms"])
        XCTAssertEqual(rules("Get it on Google Play"), ["other-platforms"])
        XCTAssertEqual(rules("Play Store"), ["other-platforms"])
        XCTAssertEqual(rules("Open the window"), [])
        XCTAssertEqual(rules("Windows and doors"), [])
    }

    func testPlaceholders() {
        XCTAssertEqual(rules("Lorem ipsum dolor sit amet"), ["placeholder"])
        XCTAssertEqual(rules("TODO: real copy"), ["placeholder"])
        XCTAssertEqual(rules("[Insert headline]"), ["placeholder"])
        XCTAssertEqual(rules("Today"), [])
    }

    func testBeta() {
        XCTAssertEqual(rules("Beta"), ["beta"])
        XCTAssertEqual(rules("Demo version"), ["beta"])
        XCTAssertEqual(rules("Alphabet"), [])
        XCTAssertEqual(rules("Betamax"), [])
    }

    // Moonwalk 1.1's replacement frames: nothing to flag.
    func testCleanFrames() {
        XCTAssertEqual(rules("Walk through anything.", "Press Record.", "Say \"circle this\".",
                             "Screenshot now, say it later.", "You talk. It writes.", "No account. On your device."), [])
    }

    func testDisableAndAllow() {
        XCTAssertEqual(Checker(disabled: ["free"]).check([TextLine("Free")]).count, 0)
        XCTAssertEqual(Checker(allowed: ["Free"]).check([TextLine("Free Fire")]).count, 0)
        XCTAssertEqual(Checker(allowed: ["Free"]).check([TextLine("$1.99")]).map(\.rule), ["price"])
    }

    func testMoreMarketplaces() {
        for said in ["Now on AltStore", "Epic Games Store", "Get the APK", "Wear OS watch faces", "On F-Droid"] {
            XCTAssertEqual(rules(said), ["other-platforms"], said)
        }
        XCTAssertEqual(rules("Pocket apk"), [])   // lowercase "apk" is usually something else
    }

    func testForKids() {
        XCTAssertEqual(rules("Made for kids"), ["kids"])
        XCTAssertEqual(rules("Safe for children"), ["kids"])
        XCTAssertEqual(rules("Kids mode"), [])
        XCTAssertEqual(Checker(disabled: ["kids"]).check([TextLine("For Kids")]).count, 0)
    }

    func testAppleEndorsement() {
        for said in ["Editor's Choice", "Editors’ Choice", "App of the Day", "Featured by Apple", "Apple Design Award winner",
                     "Approved by Apple", "Apple-recommended"] {
            XCTAssertEqual(rules(said), ["apple-endorsement"], said)
        }
        XCTAssertEqual(rules("Apple Watch app"), [])
        XCTAssertEqual(rules("Game of the week"), [])
    }

    func testClaims() {
        for said in ["#1 habit tracker", "Rated #1.", "No. 1 in 40 countries", "The best budgeting app", "Best apps of 2026",
                     "Top-rated game", "World's fastest notes", "Award-winning design"] {
            XCTAssertEqual(rules(said), ["claims"], said)
        }
        for said in ["Track #1", "Level #1", "Song #12", "Best score", "Beat your best game", "Your #1.5 pick"] {
            XCTAssertEqual(rules(said), [], said)
        }
    }

    func testRealLookingEmail() {
        XCTAssertEqual(rules("jane.doe@gmail.com"), ["real-data"])
        XCTAssertEqual(rules("jane@example.com"), [])
        XCTAssertEqual(rules("ana@mail.example.org"), [])
    }

    // Guideline 2.3.3: not merely a login page.
    func testLoginPage() {
        let login = ["9:41", "Welcome back", "Email", "Password", "Forgot password?", "Sign In", "Continue with Apple",
                     "Don't have an account? Sign up"].map { TextLine($0) }
        XCTAssertEqual(checker.check(login).map(\.rule), ["login-screen"])
        XCTAssertEqual(Checker(disabled: ["login-screen"]).check(login).count, 0)
        // A settings screen with one sign-out row is the app in use.
        let settings = ["Settings", "Account", "Sign in", "Notifications", "Appearance", "Storage", "Privacy", "Help",
                        "About"].map { TextLine($0) }
        XCTAssertEqual(checker.check(settings).map(\.rule), [])
        // A caption about signing in, over a real screen.
        XCTAssertEqual(rules("Sign in with Apple in one tap.", "Today", "3 guides", "Wi-Fi setup", "Printer", "Share"), [])
    }

    func testEveryRuleHasAUniqueID() {
        XCTAssertEqual(Set(Rules.ids).count, Rules.ids.count)
    }

    func testOneFindingPerMatch() {
        XCTAssertEqual(matches("$14.99 once", "$14.99 once"), ["$14.99"])
    }
}
