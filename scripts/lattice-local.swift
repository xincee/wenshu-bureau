import Foundation
import FoundationModels

struct ChatMessage: Decodable {
    let role: String
    let content: String
}

@main struct LocalLattice {
    static func main() async {
        let model = SystemLanguageModel.default
        guard model.isAvailable else {
            print(model.availability)
            exit(2)
        }
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            let messages = try JSONDecoder().decode([ChatMessage].self, from: data)
            guard messages.count == 2, messages[0].role == "system", messages[1].role == "user" else {
                exit(3)
            }
            let session = LanguageModelSession(instructions: messages[0].content)
            let options = GenerationOptions(sampling: .greedy)
            print(try await session.respond(to: messages[1].content, options: options).content)
        } catch {
            print(error)
            exit(4)
        }
    }
}
